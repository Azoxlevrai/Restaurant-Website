import sqlite3
import os
import json

DB_PATH = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', 'private', 'restaurant.db'))

def reset_templates():
    if not os.path.exists(DB_PATH):
        print(f"❌ Error: Database not found at {DB_PATH}")
        return

    conn = None
    try:
        conn = sqlite3.connect(DB_PATH)
        cursor = conn.cursor()

        # Read the current SMTP config which contains the templates
        cursor.execute("SELECT value FROM config_store WHERE key = 'smtp';")
        row = cursor.fetchone()

        if row:
            smtp_config = json.loads(row[0])
            if "templates" in smtp_config:
                # Delete the custom templates to force the server to use defaults
                del smtp_config["templates"]
                cursor.execute("UPDATE config_store SET value = ? WHERE key = 'smtp';", 
                               (json.dumps(smtp_config, ensure_ascii=False),))
                conn.commit()
                print("✅ Successfully reset all custom email templates (Salle & Click & Collect) to defaults.")
            else:
                print("⚠️ No custom email templates found. Already using defaults.")
        else:
            print("⚠️ SMTP config not found. Everything is already at defaults.")
        
    except sqlite3.Error as e:
        print(f"❌ An error occurred with the database: {e}")
    finally:
        if conn:
            conn.close()

if __name__ == "__main__":
    print("⚠️ Database Reset Tool: Email Templates")
    try:
        choice = input("Enter 'y' to permanently reset all Email templates to default wording (or any other key to cancel): ").strip().lower()
        if choice == 'y':
            reset_templates()
        else:
            print("Operation cancelled. Nothing was modified.")
    except EOFError:
        print("\nOperation aborted.")