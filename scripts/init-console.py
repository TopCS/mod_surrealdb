"""Initialize only the standalone Compose database, never an external instance."""
import os
from pathlib import Path
import re
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "cmd/simulator"))
from simulate import Database

password = os.environ["VIEWER_PASSWORD"]
if not re.fullmatch(r"[a-zA-Z0-9_-]{20,128}", password) or password == os.environ["SURREAL_PASS"]:
    raise SystemExit("Use a separate viewer password, 20-128 letters, digits, _ or -")
db = Database("test", "test")
db.setup()
db.sql("UPSERT fs_viewer:viewer SET login = 'viewer', hash = crypto::argon2::generate('"
       + password + "')")
