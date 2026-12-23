"""Shared protocol and limits."""

DOMAIN = "rauchmelder_backend"
ALARM_EVENT = DOMAIN + "_alarm"
VERSION = "0.1.4"
API = 1
RULE_LIMIT = 256
JOURNAL_LIMIT = 4096
EVENTS = {
    "smoke": ("smoke", "on", "fire", 4),
    "fire": ("siren", "fire", "fire", 3),
    "pre_alarm": ("siren", "pre_alarm", "pre_alarm", 2),
    "burglar": ("siren", "burglar", "burglar", 1),
    "panel": (None, "triggered", "burglar", 1),
}
TONES = {"clear": 0, "silenced": 0, "burglar": 1, "pre_alarm": 2, "fire": 3}
SIREN_EVENTS = frozenset({"fire", "pre_alarm", "burglar"})
