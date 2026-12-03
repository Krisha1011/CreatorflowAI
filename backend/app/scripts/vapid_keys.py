"""Print a new Web Push (VAPID) key pair as .env lines.

    python -m app.scripts.vapid_keys >> ../.env

Keep the private key secret. Changing the keys later means every phone has to turn
notifications on again.
"""

from app.modules.notifications.webpush import generate_vapid_keys

if __name__ == "__main__":
    public, private = generate_vapid_keys()
    print(f"VAPID_PUBLIC_KEY={public}")
    print(f"VAPID_PRIVATE_KEY={private}")
