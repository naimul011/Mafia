"""A friend forgot their PIN: .venv/bin/python -m tools.reset_pin friend@example.com   (or a phone number). Their next sign-in sets a new one."""
import sys
from pathlib import Path
from server.store import Store, contact
who = contact(sys.argv[1]) if len(sys.argv) > 1 else None
print("Give an email or a phone number with country code." if not who else
      "PIN cleared. They can now sign in with a new one." if Store(Path(__file__).parent.parent/"data"/"mafia.db").reset_pin(who) else "No profile with that email or phone.")
