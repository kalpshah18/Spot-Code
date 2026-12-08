"""Start server.py over stdio (the way Roo Code does), list its tools and call decide_mode once.

python smoke_test.py   uses a throwaway database and keyword fallbacks, so it needs no Ollama.
"""
import asyncio
import json
import os
import sys
import tempfile
from datetime import datetime, timedelta
from pathlib import Path

from mcp.client import Client
from mcp.client.stdio import StdioServerParameters

HERE = Path(__file__).resolve().parent


async def main():
    db = os.path.join(tempfile.mkdtemp(), "smoke.db")
    env = {**os.environ, "ROUTER_DB": db, "ROUTER_LLM": "off"}
    params = StdioServerParameters(command=sys.executable, args=[str(HERE / "server.py")], env=env)
    async with Client(params) as client:
        tools = await client.list_tools()
        print("tools:", ", ".join(t.name for t in tools.tools))
        deadline = (datetime.now() + timedelta(days=7)).replace(hour=17, minute=0, second=0, microsecond=0)
        result = await client.call_tool("decide_mode", {
            "engineer_id": "smoke-test",
            "task": "Add input validation to the signup form",
            "deadline": deadline.isoformat(),
            "files": ["frontend/signup/SignupForm.tsx"],
            "ticket_estimate_hours": 1.5,
        })
        assert not result.is_error, result.content
        data = result.structured_content or json.loads(result.content[0].text)
        print("mode:", data.get("mode"), "| roo_mode:", data.get("roo_mode"))
        print("reason:", data.get("reason"))
        assert data.get("mode") == "teach", data


if __name__ == "__main__":
    asyncio.run(main())
