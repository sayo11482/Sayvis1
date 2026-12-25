"""Validated API contracts. No model-generated claim is treated as an action."""

from typing import Literal
from pydantic import BaseModel, ConfigDict, Field, field_validator


class ApiModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Credentials(ApiModel):
    username: str = Field(min_length=3, max_length=40, pattern=r"^[A-Za-z0-9_.-]+$")
    # Login validates against the stored hash; old/demo passwords may be shorter.
    # New owners must still meet Setup's stronger minimum.
    password: str = Field(min_length=1, max_length=128)

    @field_validator("username", mode="before")
    @classmethod
    def normalize_username(cls, value):
        return value.strip().casefold() if isinstance(value, str) else value


class Setup(Credentials):
    password: str = Field(min_length=12, max_length=128)
    setup_token: str = Field(min_length=1, max_length=128)
    display_name: str = Field(min_length=1, max_length=80)

    @field_validator("display_name", mode="before")
    @classmethod
    def trim_name(cls, value):
        return value.strip() if isinstance(value, str) else value


MissionStatus = Literal["planned", "in_progress", "blocked", "done"]
Priority = Literal["low", "normal", "high"]
MemoryKind = Literal["note", "preference", "fact", "idea"]


class MissionCreate(ApiModel):
    title: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=2000)
    priority: Priority = "normal"

    @field_validator("title", mode="before")
    @classmethod
    def trim_title(cls, value):
        return value.strip() if isinstance(value, str) else value


class MissionUpdate(ApiModel):
    title: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=2000)
    priority: Priority | None = None
    status: MissionStatus | None = None

    @field_validator("title", mode="before")
    @classmethod
    def trim_title(cls, value):
        return value.strip() if isinstance(value, str) else value


class MemoryCreate(ApiModel):
    title: str = Field(min_length=1, max_length=120)
    content: str = Field(min_length=1, max_length=4000)
    kind: MemoryKind = "note"

    @field_validator("title", "content", mode="before")
    @classmethod
    def trim_text(cls, value):
        return value.strip() if isinstance(value, str) else value


class MemoryUpdate(ApiModel):
    title: str | None = Field(default=None, min_length=1, max_length=120)
    content: str | None = Field(default=None, min_length=1, max_length=4000)
    kind: MemoryKind | None = None

    @field_validator("title", "content", mode="before")
    @classmethod
    def trim_text(cls, value):
        return value.strip() if isinstance(value, str) else value


class AgentCreate(ApiModel):
    name: str = Field(min_length=1, max_length=60)
    specialty: str = Field(min_length=1, max_length=100)
    learning_mission: str = Field(min_length=3, max_length=1600)
    continuous_learning: bool = True

    @field_validator("name", "specialty", "learning_mission", mode="before")
    @classmethod
    def trim_text(cls, value):
        return value.strip() if isinstance(value, str) else value


class AgentUpdate(ApiModel):
    name: str | None = Field(default=None, min_length=1, max_length=60)
    specialty: str | None = Field(default=None, min_length=1, max_length=100)
    learning_mission: str | None = Field(default=None, min_length=3, max_length=1600)
    continuous_learning: bool | None = None

    @field_validator("name", "specialty", "learning_mission", mode="before")
    @classmethod
    def trim_text(cls, value):
        return value.strip() if isinstance(value, str) else value


class KnowledgeCreate(ApiModel):
    content: str = Field(min_length=1, max_length=1600)

    @field_validator("content", mode="before")
    @classmethod
    def trim_text(cls, value):
        return value.strip() if isinstance(value, str) else value


class RoomCreate(ApiModel):
    title: str = Field(min_length=1, max_length=100)
    brief: str = Field(min_length=1, max_length=1600)
    agent_ids: list[str] = Field(min_length=1, max_length=20)

    @field_validator("title", "brief", mode="before")
    @classmethod
    def trim_text(cls, value):
        return value.strip() if isinstance(value, str) else value

    @field_validator("agent_ids")
    @classmethod
    def unique_agents(cls, value):
        if len(value) != len(set(value)) or any(not item or len(item) > 64 for item in value):
            raise ValueError("Invalid participants")
        return value


class TeamMessageCreate(ApiModel):
    content: str = Field(min_length=1, max_length=1600)

    @field_validator("content", mode="before")
    @classmethod
    def trim_text(cls, value):
        return value.strip() if isinstance(value, str) else value


class TeamRunCreate(ApiModel):
    mode: Literal["discussion", "summary"] = "discussion"
    agent_ids: list[str] = Field(default_factory=list, max_length=20)

    @field_validator("agent_ids")
    @classmethod
    def unique_agents(cls, value):
        if len(value) != len(set(value)) or any(not item or len(item) > 64 for item in value):
            raise ValueError("Invalid participants")
        return value


class TeamDecisionCreate(ApiModel):
    content: str = Field(min_length=1, max_length=2000)

    @field_validator("content", mode="before")
    @classmethod
    def trim_text(cls, value):
        return value.strip() if isinstance(value, str) else value


class ModelSelection(ApiModel):
    # IDs must already be configured by the server. No URLs or paths accepted.
    model_id: str = Field(min_length=1, max_length=40, pattern=r"^[a-z0-9][a-z0-9._-]*$")


class VoiceAudioChunk(ApiModel):
    # 16 kHz, mono, little-endian signed 16-bit PCM, at most six seconds.
    # No container is decoded and no temporary audio files are created.
    audio_base64: str = Field(min_length=4, max_length=256000)
    engine: Literal["whisper", "vosk"] | None = None


class VoiceHistoryItem(ApiModel):
    role: Literal["user", "assistant"]
    text: str = Field(min_length=1, max_length=600)

    @field_validator("text", mode="before")
    @classmethod
    def trim_text(cls, value):
        return value.strip() if isinstance(value, str) else value


class VoiceReplyCreate(ApiModel):
    text: str = Field(min_length=1, max_length=1200)
    history: list[VoiceHistoryItem] = Field(default_factory=list, max_length=4)

    @field_validator("text", mode="before")
    @classmethod
    def trim_text(cls, value):
        return value.strip() if isinstance(value, str) else value


class VoiceSynthesizeCreate(ApiModel):
    text: str = Field(min_length=1, max_length=600)
    voice: Literal["parisa", "mana"] | None = None

    @field_validator("text", mode="before")
    @classmethod
    def trim_text(cls, value):
        return value.strip() if isinstance(value, str) else value
