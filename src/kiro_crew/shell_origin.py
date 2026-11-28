"""Is this process running in a remote session, and how did the person get here?

One answer for every surface that changes behaviour off a local desktop: the
``kirocrew doctor`` remote-access hint, the signed-out sign-in screen's browser
open, and the login transport. The SSH variables alone are not enough: an
AWS Systems Manager Session Manager shell sets neither ``SSH_CONNECTION`` nor
``SSH_CLIENT``.

Every function here is cheap, never raises, and answers "not detected" when it
cannot tell.
"""

from __future__ import annotations

import os

# The dashboard URL module owns both helpers; this module re-exports them.
from kiro_crew.dashboard.urls import is_ssm_session, ssh_server_address

__all__ = ["is_remote_session", "is_ssh_session", "is_ssm_session", "ssh_server_address"]


def is_ssh_session() -> bool:
    """Return ``True`` when the shell was reached over SSH."""
    return bool(os.environ.get("SSH_CONNECTION") or os.environ.get("SSH_CLIENT"))


def is_remote_session() -> bool:
    """Return ``True`` for an SSH or a Session Manager shell."""
    return is_ssh_session() or is_ssm_session()
