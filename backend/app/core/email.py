"""Outgoing email: SMTP (Gmail etc.) or the local Mailpit catcher; in-memory in tests.

Sending is synchronous from the caller's point of view (run in a thread with a
timeout) so the API can tell the user whether the email went out. A failure never
raises: the caller gets False and can offer the copy-link fallback instead.
"""

import asyncio
import logging
import smtplib
import ssl
from dataclasses import dataclass, field
from email.message import EmailMessage
from email.utils import parseaddr
from typing import Protocol

from app.core.config import get_settings

log = logging.getLogger(__name__)


@dataclass(frozen=True)
class Email:
    to: str
    subject: str
    text: str
    html: str | None = None


class Mailer(Protocol):
    name: str

    async def send(self, email: Email) -> bool: ...


class SmtpMailer:
    def __init__(
        self,
        *,
        name: str,
        host: str,
        port: int,
        username: str = "",
        password: str = "",
        starttls: bool = False,
        sender: str,
        timeout_s: int = 15,
    ) -> None:
        self.name = name
        self._host, self._port = host, port
        self._username, self._password = username, password
        self._starttls, self._sender, self._timeout = starttls, sender, timeout_s

    def _message(self, email: Email) -> EmailMessage:
        msg = EmailMessage()
        # Gmail rewrites From to the authenticated account, so default to it.
        sender = self._sender
        if self._username and not parseaddr(sender)[1]:
            sender = self._username
        msg["From"] = sender
        msg["To"] = email.to
        msg["Subject"] = email.subject
        msg.set_content(email.text)
        if email.html:
            msg.add_alternative(email.html, subtype="html")
        return msg

    def _send_sync(self, email: Email) -> None:
        with smtplib.SMTP(self._host, self._port, timeout=self._timeout) as smtp:
            if self._starttls:
                smtp.starttls(context=ssl.create_default_context())
            if self._username and self._password:
                smtp.login(self._username, self._password)
            smtp.send_message(self._message(email))

    async def send(self, email: Email) -> bool:
        try:
            await asyncio.wait_for(
                asyncio.to_thread(self._send_sync, email), timeout=self._timeout + 5
            )
        except (OSError, smtplib.SMTPException, TimeoutError) as exc:
            # Never log the password; the exception text from smtplib doesn't contain it.
            log.warning(
                "email send failed",
                extra={"mailer": self.name, "error": type(exc).__name__, "detail": str(exc)[:200]},
            )
            return False
        log.info("email sent", extra={"mailer": self.name, "subject": email.subject})
        return True


@dataclass
class MemoryMailer:
    name: str = "memory"
    outbox: list[Email] = field(default_factory=list)
    fail: bool = False

    async def send(self, email: Email) -> bool:
        if self.fail:
            return False
        self.outbox.append(email)
        return True


_mailer: Mailer | None = None


def _build() -> Mailer:
    s = get_settings()
    provider = s.email_provider
    if provider == "auto":
        provider = "smtp" if s.smtp_password else "mailpit"
    if provider == "memory":
        return MemoryMailer()
    if provider == "smtp":
        return SmtpMailer(
            name="smtp",
            host=s.smtp_host,
            port=s.smtp_port,
            username=s.smtp_username,
            password=s.smtp_password,
            starttls=s.smtp_starttls,
            sender=s.email_from,
            timeout_s=s.email_timeout_s,
        )
    return SmtpMailer(
        name="mailpit",
        host=s.mailpit_host,
        port=s.mailpit_port,
        sender=s.email_from,
        timeout_s=s.email_timeout_s,
    )


def get_mailer() -> Mailer:
    global _mailer
    if _mailer is None:
        _mailer = _build()
    return _mailer


def set_mailer(mailer: Mailer | None) -> None:
    """Test seam (None = rebuild from settings on next use)."""
    global _mailer
    _mailer = mailer
