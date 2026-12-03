import sqlite3
import os
import json

# Define the paths
CURRENT_DIR = os.path.dirname(__file__)
DB_PATH = os.path.abspath(os.path.join(CURRENT_DIR, '..', 'Private', 'restaurant.db'))

def set_admin_email():
    """Fetches current admin_config, asks for a new email, and updates the database."""
    if not os.path.exists(DB_PATH):
        print(f"❌ Error: Database not found at {DB_PATH}")
        return

    conn = None
    try:
        # Connect to the SQLite database
        conn = sqlite3.connect(DB_PATH)
        cursor = conn.cursor()

        # Fetch the current admin_config from the database
        cursor.execute("SELECT value FROM config_store WHERE key = 'admin_config'")
        row = cursor.fetchone()

        if row:
            # Parse the existing JSON string into a Python dictionary
            admin_config = json.loads(row[0])
        else:
            print("⚠️ 'admin_config' not found in database. Using default template.")
            admin_config = {
                "ownerEmail": "",
                "senderEmail": "urara.studio.contact@gmail.com",
                "senderPass": "ykpysmhrgytfnntn",
                "emailTemplate": "Bonjour,\n\nVoici votre code de connexion à usage unique : {code}\n\nCe code est valide pendant 3 minutes.\nS'il n'a pas été demandé par vous, ignorez cet email."
            }

        # Show the current email
        current_email = admin_config.get("ownerEmail", "")
        display_email = current_email if current_email else "[Empty/Not Set]"
        print(f"\nCurrent Admin Email: {display_email}")

        # Prompt for the new email
        print("-" * 50)
        new_email = input("Enter new Admin Email (press Enter to keep current): ").strip()

        # If the input is empty, we don't change anything
        if new_email == "":
            print("➡️ No input provided. Keeping the current email address.")
        else:
            # Update the dictionary with the new email
            admin_config["ownerEmail"] = new_email
            
            # Convert the dictionary back to a JSON string
            json_value = json.dumps(admin_config, ensure_ascii=False)
            
            # Save it back to the database
            cursor.execute(
                "INSERT OR REPLACE INTO config_store (key, value) VALUES (?, ?)", 
                ("admin_config", json_value)
            )
            conn.commit()
            print(f"✅ Admin Email successfully updated to: {new_email}")

    except sqlite3.Error as e:
        print(f"❌ SQLite Error: {e}")
    except json.JSONDecodeError:
        print("❌ Error: Failed to parse the database JSON configuration.")
    finally:
        # Always close the connection
        if conn:
            conn.close()

if __name__ == "__main__":
    set_admin_email()