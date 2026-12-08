"""Local LLM calls through Ollama, each with a keyword fallback so the router works without it."""
import json
import re
import urllib.request

HIGH_CATEGORIES = ["money", "auth", "data_deletion", "irreversible_migration"]
MEDIUM_FLAGS = ["public_api", "concurrency", "shared_data_writes"]

_HIGH_WORDS = {
    "money": r"payment|refund|charge|invoice|billing|payout",
    "auth": r"auth|login|password|permission|jwt|oauth",
    "data_deletion": r"delete|drop table|purge|truncate",
    "irreversible_migration": r"drop column|irreversible",
}
_MEDIUM_WORDS = {
    "public_api": r"endpoint|public api|rest|route",
    "concurrency": r"thread|lock|race condition|concurren",
    "shared_data_writes": r"shared|cache|queue",
}


def _has(text, pattern):
    return re.search(rf"\b({pattern})", text) is not None


class LLM:
    def __init__(self, cfg):
        self.c = cfg["llm"]
        self.taxonomy = cfg["topic_taxonomy"]
        self.ids = [t["id"] for t in self.taxonomy]

    @property
    def enabled(self):
        return bool(self.c.get("enabled", True))

    def _chat(self, system, user, schema):
        body = json.dumps({
            "model": self.c["model"],
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
            "stream": False,
            "format": schema,
            "options": {"temperature": 0},
        }).encode()
        req = urllib.request.Request(
            self.c["url"].rstrip("/") + "/api/chat", data=body, headers={"Content-Type": "application/json"}
        )
        with urllib.request.urlopen(req, timeout=self.c.get("timeout_s", 60)) as resp:
            data = json.load(resp)
        return json.loads(data["message"]["content"])

    def _try(self, call, fallback):
        """Returns (value, source). Falls back on any error or when the LLM is turned off."""
        if self.enabled:
            try:
                value = call()
                if value is not None:
                    return value, "llm"
            except Exception:
                pass
        return fallback(), "keywords"

    @staticmethod
    def _task_text(task, files):
        return f"Task: {task}\nFiles it will touch: {', '.join(files) if files else 'unknown'}"

    # 1. Topic tagging
    def tag_topics(self, task, files):
        def call():
            listing = "\n".join(f"- {t['id']} ({t['area']})" for t in self.taxonomy)
            schema = {
                "type": "object",
                "properties": {"topics": {"type": "array", "items": {"type": "string", "enum": self.ids}}},
                "required": ["topics"],
            }
            res = self._chat(
                "You tag software tasks with skills. Pick 1 to 3 skill ids from the list, most relevant first. "
                "Use only ids from the list.\n" + listing,
                self._task_text(task, files),
                schema,
            )
            topics = [t for t in res.get("topics", []) if t in self.ids][:3]
            return list(dict.fromkeys(topics)) or None

        def fallback():
            text = (task + " " + " ".join(files)).lower()
            hits = []
            for t in self.taxonomy:
                n = sum(1 for kw in t["keywords"] if _has(text, re.escape(kw)))
                if n:
                    hits.append((n, t["id"]))
            hits.sort(key=lambda x: -x[0])
            return [tid for _, tid in hits[:3]] or ["general"]

        return self._try(call, fallback)

    # 2. Hour estimate when the ticket has none
    def estimate_hours(self, task, files):
        def call():
            schema = {"type": "object", "properties": {"hours": {"type": "number"}}, "required": ["hours"]}
            res = self._chat(
                "Estimate how many working hours an experienced engineer with an AI assistant needs for this task. "
                "Answer with one number of hours.",
                self._task_text(task, files),
                schema,
            )
            hours = float(res["hours"])
            return hours if 0 < hours < 200 else None

        return self._try(call, lambda: None)

    # 3. Risk classification of the change
    def classify_risk(self, task, files):
        def call():
            schema = {
                "type": "object",
                "properties": {
                    "high_categories": {"type": "array", "items": {"type": "string", "enum": HIGH_CATEGORIES}},
                    "medium_flags": {"type": "array", "items": {"type": "string", "enum": MEDIUM_FLAGS}},
                    "easy_rollback": {"type": "boolean"},
                },
                "required": ["high_categories", "medium_flags", "easy_rollback"],
            }
            res = self._chat(
                "Classify the risk of a code change. high_categories: changes to money, auth or permissions, "
                "deleting data, or irreversible migrations. medium_flags: public API contract changes, concurrency, "
                "writes to shared data. easy_rollback: true only if it is behind a feature flag or trivially reverted. "
                "When unsure, include the category.",
                self._task_text(task, files),
                schema,
            )
            return {
                "high_categories": [c for c in res.get("high_categories", []) if c in HIGH_CATEGORIES],
                "medium_flags": [c for c in res.get("medium_flags", []) if c in MEDIUM_FLAGS],
                "easy_rollback": res.get("easy_rollback"),
            }

        def fallback():
            text = (task + " " + " ".join(files)).lower()
            return {
                "high_categories": [k for k, p in _HIGH_WORDS.items() if _has(text, p)],
                "medium_flags": [k for k, p in _MEDIUM_WORDS.items() if _has(text, p)],
                "easy_rollback": None,
            }

        return self._try(call, fallback)

    # 4. Quick-check question for a nearly mastered skill
    def quick_question(self, topic, task):
        def call():
            schema = {"type": "object", "properties": {"question": {"type": "string"}}, "required": ["question"]}
            res = self._chat(
                "Write one short question (one sentence) that checks whether an engineer really knows the given "
                "skill, using the task as context. It must be answerable in under 30 seconds.",
                f"Skill: {topic}\nTask: {task}",
                schema,
            )
            return res.get("question") or None

        return self._try(
            call,
            lambda: f"Quick check on {topic}: in one sentence, what is the first thing you would write or check for this task?",
        )
