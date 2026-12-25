"""Optional offline tiny-ava v2 Persian/English speech frontend.

The phoneme tables and the English fallback rules are adapted from the
Apache-2.0 tiny-ava v2 worker by Mehdi Allahyari / OncillaAI, commit
cfc21c2fda8c5808096db5e5fbb6d10ff36adbbf. The model weights are CC BY 4.0,
not Apache: Powered by tiny-ava (Mehdi Allahyari / OncillaAI),
https://huggingface.co/mehdi-hf/tiny-ava. The optional English pronunciation
lexicon is tiny-voca's CMUdict-derived lexicon; see THIRD-PARTY-NOTICES.md.

Models are loaded only from an operator-configured local directory. This
module makes no network requests and never writes generated audio to disk.
"""
from __future__ import annotations

import io
import re
import unicodedata
import wave
from pathlib import Path

# Exact symbol order from tiny-ava-v2.json. It is part of the model interface.
SYMBOLS = (
    "<pad>", "<bos>", "<eos>", "<sp>", "<unk>", ",", ".", "?", "!", ";", ":", '"', "'", "(", ")", "—", "…",
    "p", "b", "t", "d", "k", "ɡ", "f", "v", "θ", "ð", "s", "z", "ʃ", "ʒ", "h",
    "m", "n", "ŋ", "l", "ɹ", "j", "w", "tʃ", "dʒ", "ɾ", "ʔ", "q", "x", "r",
    "ə", "ɐ", "ɚ", "ᵻ", "ɪ", "i", "iː", "ɛ", "æ", "ʌ", "ɑː", "ɔ", "ɔː", "ʊ", "uː", "ɜː",
    "eɪ", "aɪ", "ɔɪ", "oʊ", "aʊ", "iə", "oː", "ɑːɹ", "ɔːɹ", "oːɹ", "ɪɹ", "ɛɹ", "ʊɹ", "aɪɚ", "aɪə", "əl", "n̩",
    "a", "e", "o", "u", "ɑ",
)
IDS = {symbol: index for index, symbol in enumerate(SYMBOLS)}
PHONES = set(SYMBOLS[17:])
VOWELS = set(SYMBOLS[46:])
PUNCT = set(SYMBOLS[5:17])
SAMPLE_RATE = 24000
REQUIRED_FILES = ("tiny-ava-v2.onnx", "g2p_encoder.onnx", "g2p_decoder.onnx", "lexicon_en.tsv")
VOICES = {"parisa": 0, "mana": 2}

_REPR_TO_IPA = {
    "a": "a", "A": "ɑ", "e": "e", "o": "o", "i": "i", "u": "u",
    "p": "p", "b": "b", "t": "t", "d": "d", "k": "k", "g": "ɡ", "q": "q", "?": "ʔ",
    "f": "f", "v": "v", "s": "s", "z": "z", "S": "ʃ", "Z": "ʒ", ";": "ʒ", "x": "x", "h": "h",
    "C": "tʃ", "j": "dʒ", "m": "m", "n": "n", "l": "l", "r": "r", "y": "j",
}
_EN_LETTERS = {
    "a": "ˈeɪ", "b": "b ˈiː", "c": "s ˈiː", "d": "d ˈiː", "e": "ˈiː", "f": "ˈɛ f", "g": "dʒ ˈiː",
    "h": "ˈeɪ tʃ", "i": "ˈaɪ", "j": "dʒ ˈeɪ", "k": "k ˈeɪ", "l": "ˈɛ l", "m": "ˈɛ m", "n": "ˈɛ n",
    "o": "ˈoʊ", "p": "p ˈiː", "q": "k j ˈuː", "r": "ˈɑːɹ", "s": "ˈɛ s", "t": "t ˈiː", "u": "j ˈuː",
    "v": "v ˈiː", "w": "d ˈʌ b əl j uː", "x": "ˈɛ k s", "y": "w ˈaɪ", "z": "z ˈiː",
}
_DIGITS = ("صفر", "یک", "دو", "سه", "چهار", "پنج", "شش", "هفت", "هشت", "نه")
_TEENS = ("ده", "یازده", "دوازده", "سیزده", "چهارده", "پانزده", "شانزده", "هفده", "هجده", "نوزده")
_TENS = ("", "", "بیست", "سی", "چهل", "پنجاه", "شصت", "هفتاد", "هشتاد", "نود")
_HUNDREDS = ("", "صد", "دویست", "سیصد", "چهارصد", "پانصد", "ششصد", "هفتصد", "هشتصد", "نهصد")
_SCALE = ("", "هزار", "میلیون", "میلیارد", "تریلیون")
_DIGIT_TRANSLATION = str.maketrans("۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩", "01234567890123456789")
_CHARACTER_TRANSLATION = str.maketrans({
    "ي": "ی", "ى": "ی", "ك": "ک", "ة": "ه", "ۀ": "ه", "أ": "ا", "إ": "ا", "ٱ": "ا",
    "ـ": "", "\u200b": "", "\u200d": "", "\ufeff": "", "\u00a0": " ",
    "،": ",", "؟": "?", "؛": ";", "«": '"', "»": '"', "‘": "'", "’": "'",
    "“": '"', "”": '"', "–": "—", "―": "—", "٬": ",",
})


class TinyAvaError(Exception):
    """The neural frontend cannot safely pronounce or synthesize this text."""


def _under_thousand(value: int) -> str:
    parts = []
    if value >= 100:
        parts.append(_HUNDREDS[value // 100])
        value %= 100
    if 10 <= value < 20:
        parts.append(_TEENS[value - 10])
    else:
        if value >= 20:
            parts.append(_TENS[value // 10])
        if value % 10:
            parts.append(_DIGITS[value % 10])
    return " و ".join(parts)


def _integer_words(raw: str) -> str:
    # Preserve leading zeros and long identifiers rather than dropping digits.
    if len(raw) > 15 or (len(raw) > 1 and raw.startswith("0")):
        return " ".join(_DIGITS[int(ch)] for ch in raw)
    value = int(raw)
    if value == 0:
        return _DIGITS[0]
    groups = []
    scale = 0
    while value:
        group = value % 1000
        if group:
            groups.append(" ".join(part for part in (_under_thousand(group), _SCALE[scale]) if part))
        value //= 1000
        scale += 1
    return " و ".join(reversed(groups))


def normalize_text(text: str) -> str:
    """Normalize text before G2P, preserving the digits the model otherwise drops.

    Decimals are read digit-by-digit after 'ممیز', preserving significant zeros.
    Numeric output is an aid, not a certified financial or accessibility reader.
    """
    value = unicodedata.normalize("NFC", text).translate(_CHARACTER_TRANSLATION).translate(_DIGIT_TRANSLATION)
    value = re.sub(r"[\u064b-\u064d\u0652-\u065f\u0670]", "", value)
    value = re.sub(r"(?<![\w])[-−](?=\d)", " منفی ", value)
    # A hyphen within an unspaced numeric expression may be a date, range or
    # subtraction. Speak the mark rather than silently omitting it or guessing.
    value = re.sub(r"(?<=\d)[-−—](?=\d)", " خط تیره ", value)
    value = value.replace("%", " درصد ").replace("٪", " درصد ")
    value = value.replace("+", " به علاوه ").replace("=", " مساوی ").replace("×", " ضربدر ").replace("*", " ضربدر ")
    value = value.replace("/", " اسلش ").replace("\\", " بک اسلش ")

    def number(match: re.Match[str]) -> str:
        whole = match.group(1).replace(",", "")
        result = _integer_words(whole)
        if match.group(2) is not None:
            result += " ممیز " + " ".join(_DIGITS[int(ch)] for ch in match.group(2))
        return f" {result} "

    value = re.sub(r"(\d{1,3}(?:,\d{3})+|\d+)(?:[.٫](\d+))?", number, value)
    # Keep English and Persian words separate even without surrounding spaces.
    value = re.sub(r"([A-Za-z])([\u0600-\u06ff])", r"\1 \2", value)
    value = re.sub(r"([\u0600-\u06ff])([A-Za-z])", r"\1 \2", value)
    return re.sub(r"\s+", " ", value).strip()


def split_chunks(text: str, limit: int = 90) -> list[str]:
    """Bound each G2P/ONNX call and retain all text, including long words."""
    if not text:
        return []
    chunks: list[str] = []
    current = ""
    for word in text.split():
        while len(word) > limit:
            if current:
                chunks.append(current)
                current = ""
            chunks.append(word[:limit])
            word = word[limit:]
        if current and len(current) + 1 + len(word) > limit:
            chunks.append(current)
            current = ""
        current = f"{current} {word}".strip()
        if word.endswith((".", "?", "!", "…")):
            chunks.append(current)
            current = ""
    if current:
        chunks.append(current)
    return chunks


def _punct_chunks(text: str) -> list[tuple[bool, str]]:
    result = []
    start = 0
    for index, ch in enumerate(text):
        if ch not in PUNCT:
            continue
        previous = text[index - 1] if index else ""
        following = text[index + 1] if index + 1 < len(text) else ""
        if ch == "'" and previous.isascii() and previous.isalnum() and following.isascii() and following.isalnum():
            continue
        segment = text[start:index].strip()
        if segment:
            result.append((False, segment))
        result.append((True, ch))
        start = index + 1
    if text[start:].strip():
        result.append((False, text[start:].strip()))
    return result


def _language_spans(text: str) -> list[tuple[str, str]]:
    spans: list[tuple[str, str]] = []
    current = ""
    words: list[str] = []
    for token in text.split():
        language = "fa" if re.search(r"[\u0600-\u06ff]", token) else ("en" if re.search(r"[A-Za-z]", token) else current)
        if language and current and language != current:
            spans.append((current, " ".join(words)))
            words = []
        if language:
            current = language
            words.append(token)
    if words:
        spans.append((current, " ".join(words)))
    return spans


def _persian_words(repr1: str) -> list[list[tuple[str, int]]]:
    words = []
    for raw in repr1.split():
        match = re.match(r"^(.*?)-(ye|e)$", raw)
        stem = (match.group(1) if match and match.group(1) else raw).replace("-", "")
        ezafe = match.group(2) if match and match.group(1) else ""
        if len(stem) >= 2 and stem[0] == "?" and stem[1] in "aAeoiu":
            stem = stem[1:]
        word: list[tuple[str, int]] = []
        i = 0
        while i < len(stem):
            if stem[i:i + 2] == "zh":
                word.append(("ʒ", 0)); i += 2
                continue
            if stem[i] in _REPR_TO_IPA:
                word.append((_REPR_TO_IPA[stem[i]], 0))
            i += 1
        for index in range(len(word) - 1, -1, -1):
            if word[index][0] in VOWELS:
                word[index] = (word[index][0], 1)
                break
        for ch in ezafe:
            if ch in _REPR_TO_IPA:
                phone = _REPR_TO_IPA[ch]
                word.append((phone, 2 if phone in VOWELS else 0))
        if word:
            words.append(word)
    return words


def _english_fallback(word: str) -> str:
    replacements = (("tion", "ʃ ə n"), ("ch", "tʃ"), ("sh", "ʃ"), ("th", "θ"), ("ph", "f"), ("ng", "ŋ"),
                    ("ee", "iː"), ("ea", "iː"), ("oo", "uː"), ("ou", "aʊ"), ("ow", "aʊ"),
                    ("ai", "eɪ"), ("ay", "eɪ"), ("ck", "k"))
    letters = {"a": "æ", "b": "b", "c": "k", "d": "d", "e": "ɛ", "f": "f", "g": "ɡ", "h": "h", "i": "ɪ", "j": "dʒ", "k": "k", "l": "l", "m": "m", "n": "n", "o": "ɑː", "p": "p", "q": "k", "r": "ɹ", "s": "s", "t": "t", "u": "ʌ", "v": "v", "w": "w", "x": "k s", "y": "j", "z": "z"}
    result = []
    i = 0
    while i < len(word):
        for source, target in replacements:
            if word.startswith(source, i):
                result.append(target); i += len(source)
                break
        else:
            if word[i] in letters:
                result.append(letters[word[i]])
            i += 1
    return " ".join(result)


class TinyAva:
    def __init__(self, directory: Path, threads: int = 2):
        import onnxruntime as ort
        self.directory = Path(directory)
        options = ort.SessionOptions()
        options.intra_op_num_threads = max(1, min(4, threads))
        options.inter_op_num_threads = 1
        self.encoder = ort.InferenceSession(str(self.directory / "g2p_encoder.onnx"), sess_options=options, providers=["CPUExecutionProvider"])
        self.decoder = ort.InferenceSession(str(self.directory / "g2p_decoder.onnx"), sess_options=options, providers=["CPUExecutionProvider"])
        self.tts = ort.InferenceSession(str(self.directory / "tiny-ava-v2.onnx"), sess_options=options, providers=["CPUExecutionProvider"])
        self.lexicon = {}
        with (self.directory / "lexicon_en.tsv").open(encoding="utf-8") as source:
            for line in source:
                word, separator, pronunciation = line.rstrip("\n").partition("\t")
                if separator:
                    self.lexicon[word] = pronunciation.strip()

    def _g2p(self, text: str, depth: int = 0) -> str:
        import numpy as np
        encoded = np.array([[value + 3 for value in text.encode("utf-8")] + [1]], dtype=np.int64)
        if encoded.shape[1] > 512:
            raise TinyAvaError("G2P input too long")
        attention = np.ones_like(encoded)
        hidden = self.encoder.run(None, {"input_ids": encoded, "attention_mask": attention})[0]
        decoded = [0]
        for _ in range(256):
            logits = self.decoder.run(None, {"decoder_input_ids": np.asarray([decoded], dtype=np.int64),
                                            "encoder_hidden_states": hidden, "encoder_attention_mask": attention})[0]
            next_id = int(np.argmax(logits[0, -1]))
            if next_id == 1:
                return bytes(value - 3 for value in decoded[1:] if 3 <= value <= 258).decode("utf-8", errors="strict").strip()
            decoded.append(next_id)
        # The small G2P sometimes loops on repeated words. Retry bounded,
        # smaller spans rather than silently accepting a truncated sentence.
        # Splitting may change contextual pronunciation, so it is still an
        # approximation; failure after two split levels uses the caller's
        # explicit fallback rather than omitting the remaining text.
        words = text.split()
        if len(words) > 1 and depth < 2:
            middle = len(words) // 2
            left = self._g2p(" ".join(words[:middle]), depth + 1)
            right = self._g2p(" ".join(words[middle:]), depth + 1)
            return " ".join(part for part in (left, right) if part)
        raise TinyAvaError("G2P did not finish")

    def _english_words(self, text: str) -> list[list[tuple[str, int]]]:
        spaced = re.sub(r"([a-z])([A-Z])", r"\1 \2", text)
        result = []
        for match in re.finditer(r"[A-Za-z]+(?:'[A-Za-z]+)?", spaced):
            original, word = match.group(), match.group().lower()
            pronunciation = self.lexicon.get(word)
            if not pronunciation:
                if (2 <= len(original) <= 4 and original.isupper() and not re.search(r"[AEIOU]", original)) or original in {"AI", "UI", "UX", "ID", "OS", "TV", "PC", "OK", "FT"}:
                    pronunciation = " ".join(_EN_LETTERS[ch] for ch in word if ch in _EN_LETTERS)
                elif word.endswith("s") and word[:-1] in self.lexicon:
                    pronunciation = self.lexicon[word[:-1]] + " z"
                elif word.endswith("ing") and (word[:-3] in self.lexicon or word[:-3] + "e" in self.lexicon):
                    pronunciation = self.lexicon.get(word[:-3], self.lexicon.get(word[:-3] + "e", "")) + " ɪ ŋ"
                elif word.endswith("ed") and (word[:-2] in self.lexicon or word[:-2] + "e" in self.lexicon):
                    pronunciation = self.lexicon.get(word[:-2], self.lexicon.get(word[:-2] + "e", "")) + " d"
                else:
                    pronunciation = _english_fallback(word)
            phones = []
            for unit in pronunciation.split():
                stress = 1 if unit.startswith("ˈ") else (2 if unit.startswith("ˌ") else 0)
                phone = unit[1:] if stress else unit
                if phone in PHONES:
                    phones.append((phone, stress))
            if phones:
                result.append(phones)
        return result

    def _phonemize(self, text: str) -> tuple[list[int], list[int]]:
        symbols = ["<bos>"]
        stress = [0]
        for is_punctuation, value in _punct_chunks(text):
            if is_punctuation:
                if symbols[-1] != value:
                    symbols.append(value); stress.append(0)
                continue
            for language, span in _language_spans(value):
                words = _persian_words(self._g2p(span)) if language == "fa" else self._english_words(span)
                if not words:
                    raise TinyAvaError("No pronunciation available")
                for word in words:
                    if symbols[-1] in PHONES or symbols[-1] == "<unk>":
                        symbols.append("<sp>"); stress.append(0)
                    for phone, emphasis in word:
                        symbols.append(phone if phone in PHONES else "<unk>")
                        stress.append(emphasis if phone in PHONES else 0)
        symbols.append("<eos>"); stress.append(0)
        if len(symbols) > 512 or not any(symbol in PHONES for symbol in symbols):
            raise TinyAvaError("Invalid phoneme sequence")
        return [IDS[item] for item in symbols], stress

    def synthesize(self, text: str, voice: str = "parisa") -> bytes:
        import numpy as np
        if voice not in VOICES:
            raise TinyAvaError("Unknown voice")
        clean = normalize_text(text)
        # Reject scripts and symbols the phonemizer would silently discard;
        # callers may fall back explicitly rather than misrepresenting audio.
        # ZWNJ and Persian combining marks are preserved for Persian G2P.
        if any(not (ch.isspace() or ch in PUNCT or ch in "-\u200c" or
                   "a" <= ch.lower() <= "z" or "\u0600" <= ch <= "\u06ff") for ch in clean):
            raise TinyAvaError("Unsupported script or symbol")
        chunks = split_chunks(clean)
        if not chunks or len(chunks) > 32:
            raise TinyAvaError("No pronounceable text")
        waves = []
        total = 0
        for chunk in chunks:
            tokens, stress = self._phonemize(chunk)
            audio = self.tts.run(None, {
                "tokens": np.asarray([tokens], dtype=np.int64), "stress": np.asarray([stress], dtype=np.int64),
                "voice": np.asarray([VOICES[voice]], dtype=np.int64), "speed": np.asarray([1.0], dtype=np.float32),
                "pitch_shift": np.asarray([0.0], dtype=np.float32), "pitch_range": np.asarray([1.05], dtype=np.float32),
            })[0].reshape(-1)
            if not 0 < len(audio) <= SAMPLE_RATE * 25 or not np.isfinite(audio).all():
                raise TinyAvaError("Invalid neural audio")
            total += len(audio)
            if total > SAMPLE_RATE * 90:
                raise TinyAvaError("Neural audio too long")
            peak = float(np.max(np.abs(audio)))
            if peak <= 1e-6:
                raise TinyAvaError("Silent neural audio")
            # A modest gain helps quiet voices while keeping ample headroom.
            gain = min(2.0, 0.95 / peak)
            waves.append(np.clip(audio * gain, -0.95, 0.95))
        gap = np.zeros(round(SAMPLE_RATE * 0.09), dtype=np.float32)
        joined = np.concatenate([part for i, audio in enumerate(waves) for part in ((gap, audio) if i else (audio,))])
        output = io.BytesIO()
        with wave.open(output, "wb") as wav:
            wav.setnchannels(1)
            wav.setsampwidth(2)
            wav.setframerate(SAMPLE_RATE)
            wav.writeframes((joined * 32767).astype("<i2").tobytes())
        return output.getvalue()
