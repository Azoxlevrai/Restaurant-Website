import sqlite3
import os
import json

# Define the path to the database. 
# This assumes the script is placed in the root folder, next to the 'private' directory.
DB_PATH = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', 'Private', 'restaurant.db'))

def update_admin_credentials():
    # Check if the database file exists first
    if not os.path.exists(DB_PATH):
        print(f"❌ Error: Database not found at {DB_PATH}")
        print("Make sure you are running this script from the root folder of your project.")
        return

    conn = None
    try:
        # Connect to the SQLite database
        conn = sqlite3.connect(DB_PATH)
        cursor = conn.cursor()

        # Fetch the current admin_config from the config_store table
        cursor.execute("SELECT value FROM config_store WHERE key = 'admin_config';")
        row = cursor.fetchone()

        if row:
            try:
                # Parse the JSON string from the database
                admin_config = json.loads(row[0])
            except json.JSONDecodeError:
                print("❌ Error: Invalid JSON in the database for 'admin_config'.")
                return
        else:
            print("⚠️ 'admin_config' not found in the database. Creating a new entry.")
            admin_config = {}

        # Show current values
        current_email = admin_config.get('senderEmail', 'Not set')
        current_pass = admin_config.get('senderPass', 'Not set')

        print(f"Current senderEmail: {current_email}")
        print(f"Current senderPass: {current_pass}")
        print("-" * 40)

        # Prompt for new values
        new_email = input("Enter new senderEmail (leave blank to keep current): ").strip()
        new_pass = input("Enter new senderPass (leave blank to keep current): ").strip()

        # Update the dictionary if new values were provided
        updated = False
        if new_email:
            admin_config['senderEmail'] = new_email
            updated = True
        if new_pass:
            # Remove any spaces from the password before storing it
            admin_config['senderPass'] = new_pass.replace(" ", "")
            updated = True

        if updated:
            # Convert the updated dictionary back to a JSON string
            new_value_str = json.dumps(admin_config)

            # Save the new JSON string to the database
            if row:
                cursor.execute("UPDATE config_store SET value = ? WHERE key = 'admin_config';", (new_value_str,))
            else:
                cursor.execute("INSERT INTO config_store (key, value) VALUES ('admin_config', ?);", (new_value_str,))

            # Commit the changes to permanently save the update
            conn.commit()
            print("✅ Successfully updated admin_config credentials!")
        else:
            print("No changes made. Operation finished.")

    except sqlite3.Error as e:
        print(f"❌ An error occurred with the database: {e}")
    finally:
        # Always close the connection
        if conn:
            conn.close()

if __name__ == "__main__":
    print("⚙️  Admin Config Update Tool")
    try:
        update_admin_credentials()
    except EOFError:
        print("\nOperation aborted.")