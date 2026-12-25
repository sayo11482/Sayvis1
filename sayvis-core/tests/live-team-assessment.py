"""Two synthetic turns through the real Core API and an existing local GGUF.

Requires development dependencies, llama-cpp-python, and SAYVIS_TEST_GGUF set
explicitly to an existing local GGUF. Nothing is downloaded or sent to a cloud
provider. The temporary SQLite database is removed afterwards. Output is printed
for manual review; completed runs do not imply correct answers or model quality.
"""
import json
import os
import tempfile
import time
from pathlib import Path

from fastapi.testclient import TestClient
from sayvis.app import create_app
from sayvis.config import Settings

raw_model = os.environ.get('SAYVIS_TEST_GGUF', '')
if not raw_model:
    raise SystemExit('Set SAYVIS_TEST_GGUF to an existing, trusted local GGUF file.')
model_path = Path(raw_model).expanduser().resolve()
if not model_path.is_file() or model_path.suffix.lower() != '.gguf':
    raise SystemExit('SAYVIS_TEST_GGUF must point to an existing GGUF file.')

# Test-only process environment: never inherit cloud-provider credentials.
for key in ('OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'XAI_API_KEY', 'GEMINI_API_KEY', 'ARENA_API_KEY', 'OPENMAUSBOT_TOKEN'):
    os.environ.pop(key, None)
os.environ['SAYVIS_CONFERENCE_CLOUD'] = '0'
os.environ['SAYVIS_OPENMAUSBOT_ENABLE'] = '0'
TOKEN = 'synthetic-core-real-model-setup-token'
QUESTIONS = [
    'پروژهٔ فرضی سپید رنگ آبی دارد. رنگ پروژه چیست؟',
    'در پیام قبلی رنگ پروژه چه بود؟ اگر نمی‌دانی بگو.',
]


def expect(response, code):
    if response.status_code != code:
        raise RuntimeError(f'Expected HTTP {code}, got {response.status_code}: {response.text[:500]}')
    return response.json()


def main():
    with tempfile.TemporaryDirectory(prefix='sayvis-real-team-') as directory:
        settings = Settings(database_path=Path(directory) / 'test.sqlite3', setup_token=TOKEN,
                            secure_cookie=False, local_model_path=model_path, local_model_label='Local assessment model',
                            local_model_context=2048, local_model_threads=2, local_model_family='generic')
        app = create_app(settings)
        try:
            with TestClient(app) as client:
                auth = expect(client.post('/api/auth/setup', json={'username': 'testowner', 'display_name': 'مالک آزمایشی',
                              'password': 'synthetic-test-password', 'setup_token': TOKEN}), 201)
                headers = {'X-CSRF-Token': auth['csrf']}
                agent = expect(client.post('/api/team/agents', headers=headers, json={'name': 'بررسی‌کننده',
                               'specialty': 'پاسخ کوتاه فارسی', 'learning_mission': 'دقت به متن گفتگو', 'continuous_learning': False}), 201)
                room = expect(client.post('/api/team/rooms', headers=headers, json={'title': 'اتاق آزمایشی',
                              'brief': 'بررسی پاسخ و پیگیری', 'agent_ids': [agent['id']]}), 201)
                rid = room['id']
                for question in QUESTIONS:
                    expect(client.post(f'/api/team/rooms/{rid}/messages', headers=headers, json={'content': question}), 201)
                    started = time.monotonic()
                    expect(client.post(f'/api/team/rooms/{rid}/runs', headers=headers,
                                       json={'mode': 'discussion', 'agent_ids': [agent['id']]}), 202)
                    deadline = time.monotonic() + 240
                    while True:
                        result = expect(client.get(f'/api/team/rooms/{rid}'), 200)
                        if result['run'] and result['run']['status'] in ('completed', 'failed', 'cancelled', 'interrupted'):
                            break
                        if time.monotonic() > deadline:
                            raise TimeoutError('Local CPU team run did not finish')
                        time.sleep(.2)
                    answers = [message['content'] for message in result['messages'] if message['author_type'] == 'agent']
                    item = {'question': question, 'status': result['run']['status'], 'error': result['run']['error'],
                            'elapsedMs': round((time.monotonic() - started) * 1000),
                            'answer': answers[-1] if answers else '', 'proposedDecision': result['proposed_decision']}
                    print(json.dumps(item, ensure_ascii=False), flush=True)
                    if item['status'] != 'completed':
                        raise RuntimeError('Local CPU inference did not complete')
            print('Review the answers manually; completion does not establish accuracy.', flush=True)
        finally:
            loaded = app.state.local_model._model
            # A timeout may leave the daemon worker inside native inference;
            # never free its model from another thread while it is busy.
            if loaded is not None and not app.state.local_model.status()['busy']:
                loaded.close()


if __name__ == '__main__':
    main()
