"""Router: runs the full flow (tag, estimate, risk, decide) and the updates after a task."""
from datetime import datetime, timedelta

from . import mastery as mst
from .decide import ORDER, decide
from .risk import LEVELS, SAFEGUARDS, score
from .timeest import baseline, calibrate, mode_times, to_local_naive, working_hours

AGENT_HINTS = {
    "teach": "Teach: do not write the solution. Explain, give hints, ask questions; the engineer writes the code.",
    "partial": "Partial: write the skeleton or the hardest part, leave clear TODOs for the engineer to finish.",
    "do": "Do: write the code, then give a short summary of what you did and why.",
}


class Router:
    def __init__(self, store, cfg, llm, now=None):
        self.store = store
        self.cfg = cfg
        self.llm = llm
        self._now = now or datetime.now

    def now(self):
        return to_local_naive(self._now())

    # helpers
    def _week_start(self):
        n = self.now()
        return datetime.combine((n - timedelta(days=n.weekday())).date(), datetime.min.time())

    def budget(self, engineer_id):
        eng = self.store.engineer(engineer_id, self.cfg)
        total = eng["weekly_hours"] * self.cfg["learning_budget_pct"]
        spent = self.store.learning_hours_spent(engineer_id, self._week_start().isoformat())
        return round(max(0.0, total - spent), 2), round(total, 2)

    def _area(self, topic):
        for t in self.cfg["topic_taxonomy"]:
            if t["id"] == topic:
                return t["area"]
        return None

    def skill_score(self, engineer_id, topic):
        """Effective score; with no record yet, start from the average of the same area."""
        now, hl = self.now(), self.cfg["decay_half_life_days"]
        row = self.store.mastery(engineer_id, topic)
        if row:
            return mst.effective(row["m"], row["last_seen"], now, hl), "record"
        area = self._area(topic)
        same_area = [
            mst.effective(r["m"], r["last_seen"], now, hl)
            for r in self.store.all_mastery(engineer_id)
            if self._area(r["topic"]) == area and area != "general"
        ]
        if same_area:
            return sum(same_area) / len(same_area), f"no record yet, using {area} average"
        return 0.0, "no record yet"

    def _response(self, task_id):
        t = self.store.task(task_id)
        inputs = t["inputs"]
        budget_left, budget_total = self.budget(t["engineer_id"])
        mode = t["mode"]
        return {
            "task_id": task_id,
            "status": t["status"],
            "mode": mode,
            "roo_mode": self.cfg["roo_modes"].get(mode) if mode else None,
            "agent_instructions": AGENT_HINTS.get(mode),
            "reason": " ".join(t["decision_path"] or []),
            "safeguards": SAFEGUARDS[t["risk_level"]],
            "skills": inputs["scores"],
            "weakest_skill": inputs["weakest"],
            "risk_level": t["risk_level"],
            "risk_reasons": t["risk_reasons"],
            "hours": inputs.get("hours"),
            "hours_source": t["t_do_source"],
            "usable_hours": inputs["usable_hours"],
            "learning_cost_hours": t["learning_cost"],
            "learning_budget_left_hours": budget_left,
            "learning_budget_week_hours": budget_total,
            "learning_card": inputs.get("learning_card", False),
            "warning": inputs.get("warning"),
            "sources": inputs["sources"],
        }

    def _apply(self, task_id, result):
        """Save a finished decision and create the learning card if one is needed."""
        t = self.store.task(task_id)
        inputs = dict(t["inputs"])
        inputs.update(hours=result["hours"], learning_card=result["learning_card"], warning=result["warning"],
                      m_used=result["m_used"])
        self.store.update_task(
            task_id,
            mode=result["mode"],
            ideal_mode=result["ideal_mode"],
            decision_path=result["path"],
            learning_cost=result["learning_cost"],
            status="open",
            inputs=inputs,
        )
        if result["learning_card"]:
            self.store.add_card(t["engineer_id"], inputs["weakest"], task_id, self.now().isoformat())

    # tools
    def decide_mode(self, engineer_id, task, deadline, files=None, labels=None,
                    ticket_estimate_hours=None, size=None, is_hotfix=False):
        files = files or []
        labels = labels or []
        cfg = self.cfg
        eng = self.store.engineer(engineer_id, cfg)
        now = self.now()

        topics, tag_src = self.llm.tag_topics(task, files)
        scores, score_notes = {}, {}
        for topic in topics:
            s, note = self.skill_score(engineer_id, topic)
            scores[topic], score_notes[topic] = round(s, 3), note
        weakest = min(scores, key=scores.get)
        m = scores[weakest]

        llm_hours, est_src = (None, None)
        if ticket_estimate_hours is None:
            llm_hours, est_src = self.llm.estimate_hours(task, files)
        t_do, t_src = baseline(ticket_estimate_hours, llm_hours, size, cfg["size_defaults_hours"])

        flags, risk_src = self.llm.classify_risk(task, files)
        stats = {f: s for f in files if (s := self.store.file_stat(f))}
        risk_level, reasons, _ = score(files, labels, is_hotfix, flags, stats, cfg)

        deadline_dt = to_local_naive(datetime.fromisoformat(deadline))
        hours_left = working_hours(now, deadline_dt, cfg["workday_start_hour"], cfg["workday_end_hour"], cfg["workdays"])
        usable = round(hours_left * cfg["time_buffer"], 2)
        budget_left, _ = self.budget(engineer_id)

        inputs = {
            "scores": scores, "score_notes": score_notes, "weakest": weakest, "m": m,
            "k_teach": eng["k_teach"], "k_partial": eng["k_partial"],
            "usable_hours": usable, "budget_left": budget_left,
            "sources": {"topics": tag_src, "hours": t_src, "risk": risk_src},
        }
        result = decide(m, risk_level, t_do, eng["k_teach"], eng["k_partial"], usable, budget_left, cfg)
        task_id = self.store.insert_task(
            engineer_id=engineer_id, description=task, deadline=deadline_dt.isoformat(), created=now.isoformat(),
            topics=topics, inputs=inputs, risk_level=risk_level, risk_reasons=reasons,
            t_do=t_do, t_do_source=t_src, decision_path=result["path"],
            status="awaiting_quick_check" if result["needs_quick_check"] else "open",
        )
        if result["needs_quick_check"]:
            question, _ = self.llm.quick_question(weakest, task)
            out = self._response(task_id)
            out.update(status="awaiting_quick_check", question=question,
                       agent_instructions="Ask the engineer this question, judge the answer, then call answer_quick_check.")
            return out
        self._apply(task_id, result)
        return self._response(task_id)

    def answer_quick_check(self, task_id, correct):
        t = self.store.task(task_id)
        if t["status"] != "awaiting_quick_check":
            raise ValueError(f"Task {task_id} is not waiting for a quick check")
        i = t["inputs"]
        result = decide(i["m"], t["risk_level"], t["t_do"], i["k_teach"], i["k_partial"],
                        i["usable_hours"], i["budget_left"], self.cfg, quick_check=bool(correct))
        result["path"] = (t["decision_path"] or []) + result["path"]
        if correct:
            self._bump(t["engineer_id"], i["weakest"], self.cfg["mastery_deltas"]["quick_check"])
        self._apply(task_id, result)
        return self._response(task_id)

    def check_progress(self, task_id, hours_elapsed, progress):
        """progress = share of the task done, 0..1. Steps down one level if the engineer is behind."""
        t = self.store.task(task_id)
        mode = t["mode"]
        if t["status"] != "open" or mode is None:
            raise ValueError(f"Task {task_id} is not in progress")
        i = t["inputs"]
        planned = i["hours"][mode]
        if mode == "do":
            return {"task_id": task_id, "action": "none", "reason": "Already in Do mode."}
        if hours_elapsed < self.cfg["recheck_point"] * planned:
            return {"task_id": task_id, "action": "none",
                    "reason": f"Too early to judge: check after {self.cfg['recheck_point'] * planned:.1f}h of {planned:.1f}h."}
        expected = min(1.0, hours_elapsed / planned)
        if progress >= self.cfg["behind_ratio"] * expected:
            return {"task_id": task_id, "action": "none",
                    "reason": f"On pace: {progress:.0%} done after {hours_elapsed:.1f}h of a {planned:.1f}h plan."}
        new_mode = ORDER[ORDER.index(mode) + 1]
        times = mode_times(t["t_do"], i.get("m_used", i["m"]), i["k_teach"], i["k_partial"])
        path = (t["decision_path"] or []) + [
            f"Progress check: {progress:.0%} done after {hours_elapsed:.1f}h of a {planned:.1f}h plan, which is behind; "
            f"stepped down from {mode.title()} to {new_mode.title()} and saved a learning card."
        ]
        self.store.update_task(task_id, mode=new_mode, stepped_down=1, decision_path=path,
                               learning_cost=round(times[new_mode] - t["t_do"], 2))
        self.store.add_card(t["engineer_id"], i["weakest"], task_id, self.now().isoformat())
        out = self._response(task_id)
        out["action"] = "stepped_down"
        return out

    def recheck_risk(self, task_id, changed_files, diff_summary=""):
        """Before merge: score risk again on the actual changes. Only ever raises the level."""
        t = self.store.task(task_id)
        flags, src = self.llm.classify_risk(diff_summary or t["description"], changed_files)
        stats = {f: s for f in changed_files if (s := self.store.file_stat(f))}
        new_level, reasons, _ = score(changed_files, [], False, flags, stats, self.cfg)
        old_level = t["risk_level"]
        escalated = LEVELS.index(new_level) > LEVELS.index(old_level)
        if escalated:
            self.store.update_task(task_id, risk_level=new_level, risk_reasons=reasons,
                                   risk_stage="diff", risk_escalated=1)
        final = new_level if escalated else old_level
        return {
            "task_id": task_id,
            "risk_before": old_level,
            "risk_on_diff": new_level,
            "escalated": escalated,
            "risk_level": final,
            "reasons": reasons if escalated else t["risk_reasons"],
            "merge_safeguards": SAFEGUARDS[final],
            "source": src,
        }

    def _bump(self, engineer_id, topic, delta, kind=None, hints=None, refresh=True):
        before, _ = self.skill_score(engineer_id, topic)
        after = mst.clamp(before + delta)
        self.store.upsert_mastery(
            engineer_id, topic, after, self.now().isoformat() if refresh else None,
            taught_inc=1 if kind == "taught" else 0, solo_inc=1 if kind == "solo" else 0, hints_last=hints,
        )
        return round(before, 3), round(after, 3)

    def log_outcome(self, task_id, actual_hours, hints_used=0, wrote_solo=False, tests_passed=False):
        t = self.store.task(task_id)
        if t["status"] != "open":
            raise ValueError(f"Task {task_id} is not open (status: {t['status']})")
        eid, mode, i = t["engineer_id"], t["mode"], t["inputs"]
        delta, kind = mst.evidence_delta(mode, wrote_solo, tests_passed, self.cfg["mastery_deltas"])
        skills, cards_closed = {}, []
        for topic in t["topics"]:
            if delta:
                before, after = self._bump(eid, topic, delta, kind, hints_used)
                if delta > 0 and self.store.close_cards(eid, topic):
                    cards_closed.append(topic)
            else:
                before = after = round(self.skill_score(eid, topic)[0], 3)
            skills[topic] = {"before": before, "after": after, "evidence": kind or "none (AI did the work)"}

        pace = None
        if mode in ("teach", "partial"):
            col = "k_" + mode
            eng = self.store.engineer(eid, self.cfg)
            k_new = calibrate(eng[col], actual_hours, t["t_do"], i.get("m_used", i["m"]), self.cfg["calibration_alpha"])
            self.store.set_k(eid, col, k_new)
            pace = {col: {"before": round(eng[col], 3), "after": round(k_new, 3)}}

        learning = 0.0 if mode == "do" else max(0.0, actual_hours - t["t_do"])
        self.store.update_task(task_id, status="done", actual_hours=actual_hours,
                               actual_learning_cost=round(learning, 2), hints_used=hints_used,
                               wrote_solo=int(bool(wrote_solo)), tests_passed=int(bool(tests_passed)))
        budget_left, budget_total = self.budget(eid)
        return {
            "task_id": task_id,
            "mode": mode,
            "skills": skills,
            "learning_cards_closed": cards_closed,
            "pace": pace,
            "learning_hours_used": round(learning, 2),
            "learning_budget_left_hours": budget_left,
            "learning_budget_week_hours": budget_total,
        }

    def report_bug(self, engineer_id, topic):
        before, after = self._bump(engineer_id, topic, self.cfg["mastery_deltas"]["bug"])
        return {"engineer_id": engineer_id, "skill": topic, "before": before, "after": after}

    def get_profile(self, engineer_id):
        eng = self.store.engineer(engineer_id, self.cfg)
        now, hl = self.now(), self.cfg["decay_half_life_days"]
        budget_left, budget_total = self.budget(engineer_id)
        return {
            "engineer_id": engineer_id,
            "skills": {
                r["topic"]: {
                    "score": round(mst.effective(r["m"], r["last_seen"], now, hl), 3),
                    "stored": round(r["m"], 3),
                    "last_used": r["last_seen"],
                    "times_taught": r["times_taught"],
                    "times_solo": r["times_solo"],
                }
                for r in self.store.all_mastery(engineer_id)
            },
            "pace": {"k_teach": round(eng["k_teach"], 3), "k_partial": round(eng["k_partial"], 3)},
            "learning_budget_left_hours": budget_left,
            "learning_budget_week_hours": budget_total,
            "open_learning_cards": self.store.open_cards(engineer_id),
            "recent_tasks": self.store.recent_tasks(engineer_id),
        }
