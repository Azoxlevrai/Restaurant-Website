import sqlite3
import os

# Define the path to the database. 
# Since the script is in the 'Data_Manager' folder and the database is in the 'Private' folder,
# we use '..' to go up to the root directory, and then go into 'Private'.
# os.path.abspath() cleans up the path so it resolves perfectly.
DB_PATH = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', 'Private', 'restaurant.db'))

def clear_bad_ips(specific_ip=None):
    # Check if the database file exists first
    if not os.path.exists(DB_PATH):
        print(f"❌ Error: Database not found at {DB_PATH}")
        print("Make sure the 'Private' folder is located correctly relative to 'Data_Manager'.")
        return

    conn = None
    try:
        # Connect to the SQLite database
        conn = sqlite3.connect(DB_PATH)
        cursor = conn.cursor()

        if specific_ip:
            # Execute the DELETE query for a specific row
            cursor.execute("DELETE FROM bad_ips WHERE ip = ?;", (specific_ip,))
            deleted_ips = cursor.rowcount
            if deleted_ips > 0:
                print(f"✅ Successfully deleted {deleted_ips} row(s) for IP '{specific_ip}'.")
            else:
                print(f"⚠️ No record found for IP '{specific_ip}'.")
        else:
            # Execute the DELETE query for ALL bad_ips
            cursor.execute("DELETE FROM bad_ips;")
            deleted_ips = cursor.rowcount
            print(f"✅ Successfully deleted ALL {deleted_ips} rows from the 'bad_ips' table.")
        
        # Commit the changes to permanently save the deletion
        conn.commit()
        
        # Optional: Vacuum to reclaim unused disk space after deletion
        cursor.execute("VACUUM;")
        
    except sqlite3.Error as e:
        print(f"❌ An error occurred with the database: {e}")
    finally:
        # Always close the connection
        if conn:
            conn.close()

if __name__ == "__main__":
    print("⚠️ Database Deletion Tool: bad_ips (resetting login cooldowns and bans)")
    try:
        choice = input("Enter 'all' to delete everything, 'specific' for a single IP (or 'y' for quick delete all): ").strip().lower()
        
        if choice == 'all':
            confirm = input("Are you SURE you want to permanently delete ALL IP bans? (y/n): ").strip().lower()
            if confirm == 'y':
                clear_bad_ips()
            else:
                print("Operation cancelled. Nothing was deleted.")
        elif choice == 'y':
            # Support for the automated reset_restaurant_settings.py script
            clear_bad_ips()
        elif choice == 'specific':
            target = input("Enter the specific IP address to delete (unban): ").strip()
            if target:
                clear_bad_ips(target)
            else:
                print("No IP provided. Operation cancelled.")
        else:
            print("Invalid choice. Operation cancelled. Nothing was deleted.")
    except EOFError:
        print("\nOperation aborted.")