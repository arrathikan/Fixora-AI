"""Explicit operator-only model setup. Neither API nor worker can trigger downloads."""

import hashlib
import os
import tempfile

import httpx

from app.core.config import Settings
from app.knowledge.embeddings import FILES, REVISION


def main():
    root = Settings().knowledge_model_dir
    root.mkdir(parents=True, exist_ok=True, mode=0o700)
    for name, checksum in FILES.items():
        target = root / name
        if target.is_file() and hashlib.sha256(target.read_bytes()).hexdigest() == checksum:
            continue
        path = name if name == "tokenizer.json" else "onnx/" + name
        url = f"https://huggingface.co/Xenova/multilingual-e5-small/resolve/{REVISION}/{path}"
        with tempfile.NamedTemporaryFile(dir=root, delete=False) as temp:
            try:
                with httpx.stream(
                    "GET", url, timeout=60, follow_redirects=True, trust_env=False
                ) as response:
                    response.raise_for_status()
                    sha = hashlib.sha256()
                    for part in response.iter_bytes(65536):
                        if temp.tell() + len(part) > 160 * 1024 * 1024:
                            raise ValueError("file_size")
                        sha.update(part)
                        temp.write(part)
                if sha.hexdigest() != checksum:
                    raise ValueError("checksum_mismatch")
                temp.close()
                os.replace(temp.name, target)
            finally:
                if os.path.exists(temp.name):
                    os.unlink(temp.name)
    print("Verified multilingual E5 files.")


if __name__ == "__main__":
    main()
