from pydantic import BaseModel, ConfigDict


class In(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
