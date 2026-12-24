"""The second privacy gate: Presidio, on this machine, before anything is stored.

The first gate is in the browser, which parses the file, replaces identifiers
with keyed hashes and sends only typed fields. This module distrusts that
result. A batch or note that still looks like it identifies a person is
rejected whole and never written or logged. If Presidio cannot load, imports
stop: there is no fallback that skips the check.
"""

from __future__ import annotations

import re
import threading
from collections.abc import Iterable


THRESHOLD = 0.5
# Detected but harmless here: "retires in 2029", "California munis", "S&P 500".
HARMLESS = {"DATE_TIME", "LOCATION", "NRP", "ORGANIZATION", "URL"}
TICKER = re.compile(r"^\^?[A-Z]{1,5}(-[A-Z]{1,2})?$")
LONG_NUMBER = re.compile(r"\d[\d\- ]{5,}\d")
STREET = re.compile(
    r"\b\d{1,6}\s+(?:[A-Z][\w.]*\s+){1,4}(?:st|street|ave|avenue|rd|road|dr|drive|ln|lane|blvd|ct|court|way|pl|place)\b",
    re.IGNORECASE)


class PrivacyError(Exception):
    """Carries entity types only, never the text that triggered them."""

    def __init__(self, entities: Iterable[str]):
        self.entities = sorted(set(entities))
        super().__init__(", ".join(self.entities))


class GuardUnavailable(Exception):
    pass


def valid_cusip(code: str) -> bool:
    if not re.fullmatch(r"[0-9A-Z*@#]{8}[0-9]", code):
        return False
    total = 0
    for i, ch in enumerate(code[:8]):
        v = int(ch) if ch.isdigit() else {"*": 36, "@": 37, "#": 38}.get(ch) or ord(ch) - 55
        v *= 1 + i % 2
        total += v // 10 + v % 10
    return (10 - total % 10) % 10 == int(code[8])


def valid_symbol(symbol: str) -> bool:
    """A ticker or a CUSIP with a correct check digit, so an SSN cannot pass as one."""
    return bool(TICKER.match(symbol)) or valid_cusip(symbol)


class Guard:
    def __init__(self) -> None:
        self._engine = None
        self._error: str | None = None
        self._lock = threading.Lock()

    def load(self) -> None:
        with self._lock:
            if self._engine or self._error:
                return
            try:
                import tldextract.tldextract as tld
                from presidio_analyzer import AnalyzerEngine
                from presidio_analyzer.nlp_engine import NlpEngineProvider

                # Presidio's email recognizer would download the public suffix
                # list on first use. Use the copy bundled with tldextract.
                tld.TLD_EXTRACTOR = tld.TLDExtract(suffix_list_urls=())
                nlp = NlpEngineProvider(nlp_configuration={
                    "nlp_engine_name": "spacy",
                    "models": [{"lang_code": "en", "model_name": "en_core_web_sm"}],
                }).create_engine()
                self._engine = AnalyzerEngine(nlp_engine=nlp, supported_languages=["en"])
            except Exception as e:  # any failure must close the gate
                self._error = type(e).__name__

    @property
    def state(self) -> str:
        return "ready" if self._engine else "failed" if self._error else "loading"

    def scan(self, text: str) -> set[str]:
        self.load()
        if not self._engine:
            raise GuardUnavailable(self._error or "not loaded")
        found = {r.entity_type for r in self._engine.analyze(text, "en")
                 if r.score >= THRESHOLD and r.entity_type not in HARMLESS}
        for m in LONG_NUMBER.finditer(text):
            if len(re.sub(r"\D", "", m[0])) >= 7:
                found.add("ACCOUNT_OR_ID_NUMBER")
        if STREET.search(text):
            found.add("ADDRESS")
        return found

    def check_note(self, text: str) -> None:
        # spaCy misses names in odd casing, so look at a title-cased copy as well.
        found = self.scan(text) | (self.scan(text.title()) & {"PERSON"} if text.islower() else set())
        if found:
            raise PrivacyError(found)

    def check_symbols(self, symbols: Iterable[str]) -> None:
        """Symbols are the only strings in a batch that are not enums, dates or hashes."""
        self.load()
        if not self._engine:
            raise GuardUnavailable(self._error or "not loaded")
        found: set[str] = set()
        for s in set(symbols):
            if TICKER.match(s):
                continue  # up to five letters: nothing for a recognizer to find
            if not valid_cusip(s):
                found.add("UNRECOGNIZED_SYMBOL")
            found |= self.scan(s) - {"ACCOUNT_OR_ID_NUMBER", "PERSON"}
        if found:
            raise PrivacyError(found)


__all__ = ["Guard", "GuardUnavailable", "PrivacyError", "valid_cusip", "valid_symbol"]
