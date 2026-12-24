from app.db.base import Base
from app.knowledge.schema_v1 import schema

tables = schema(Base.metadata)
source = tables["source"]
document = tables["document"]
version = tables["version"]
scope = tables["scope"]
job = tables["job"]
review = tables["review"]
embedding = tables["embedding"]
chunk = tables["chunk"]
figure = tables["figure"]
code = tables["code"]
