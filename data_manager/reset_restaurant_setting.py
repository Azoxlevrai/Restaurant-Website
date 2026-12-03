import sqlite3
import os
import sys
import subprocess
import json

# Define the paths
CURRENT_DIR = os.path.dirname(__file__)
DB_PATH = os.path.abspath(os.path.join(CURRENT_DIR, '..', 'Private', 'restaurant.db'))

# Default configuration extracted from your database snippet
DEFAULT_CONFIGS = {
    "settings": {
        "totalSeats": 30, "interiorSeats": 0, "terraceSeats": 0, "tables2": 0, "tables4": 0, "tables6": 0,
        "combinableTables": True, "avgDuration": 90, "lateTolerance": 15, "noShowRate": 5, "lateRate": 10,
        "walkInMargin": 10, "maxGroupSize": 8
    },
    "schedule": {
        "weekly": {"0": [], "1": [], "2": [], "3": [], "4": [], "5": [], "6": []},
        "special": {}
    },
    "menu_sections": [
        {"id": "default", "name": "Nos Plats"}
    ],
    "smtp": {},
    "admin_config": {
        "ownerEmail": "",  # Deliberately left empty as requested
        "senderEmail": "urara.studio.contact@gmail.com",
        "senderPass": "ykpysmhrgytfnntn",
        "emailTemplate": "Bonjour,\n\nVoici votre code de connexion à usage unique : {code}\n\nCe code est valide pendant 3 minutes.\nS'il n'a pas été demandé par vous, ignorez cet email."
    }
}

def reset_config_store():
    """Resets the config_store table with the default JSON data."""
    if not os.path.exists(DB_PATH):
        print(f"❌ Error: Database not found at {DB_PATH}")
        return

    conn = None
    try:
        conn = sqlite3.connect(DB_PATH)
        cursor = conn.cursor()

        print("\n🔄 Resetting 'config_store' table...")
        
        for key, value in DEFAULT_CONFIGS.items():
            # Convert the dictionary back to a JSON string
            json_value = json.dumps(value, ensure_ascii=False)
            
            # Use INSERT OR REPLACE to update existing keys or create them if missing
            cursor.execute(
                "INSERT OR REPLACE INTO config_store (key, value) VALUES (?, ?)", 
                (key, json_value)
            )
            print(f"  - Configuration '{key}' has been reset.")
        
        conn.commit()
        print("✅ 'config_store' updated successfully.")

    except sqlite3.Error as e:
        print(f"❌ SQLite Error: {e}")
    finally:
        if conn:
            conn.close()

def call_deletion_scripts():
    """Calls the four separate deletion scripts."""
    # List of scripts based on the screenshot provided, now including metric data
    scripts = [
        "delete_email_data.py",
        "delete_ip_data.py",
        "delete_reservation_data.py",
        "delete_metric_data.py"
    ]

    for script in scripts:
        script_path = os.path.join(CURRENT_DIR, script)
        if os.path.exists(script_path):
            print(f"\n🚀 Launching {script}...")
            try:
                # sys.executable ensures we use the exact same Python interpreter.
                # input="y\n" simulates typing 'y' and pressing Enter to bypass the warnings.
                subprocess.run([sys.executable, script_path], input="y\n", text=True, check=True)
            except subprocess.CalledProcessError as e:
                print(f"❌ Error while executing {script}: {e}")
        else:
            print(f"⚠️ Script not found in the current directory: {script}")

if __name__ == "__main__":
    print("⚠️ WARNING: This will run all 4 deletion scripts AND reset all settings to defaults.")
    confirm = input("Are you sure you want to proceed? (y/n): ")
    
    if confirm.strip().lower() == 'y':
        call_deletion_scripts()
        reset_config_store()
        print("\n🎉 Full database reset completed successfully!")
    else:
        print("Operation cancelled. Nothing was changed.")