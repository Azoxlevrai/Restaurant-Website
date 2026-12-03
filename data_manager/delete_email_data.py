import sqlite3
import os

# Define the path to the database. 
# This assumes the script is placed in the root folder, next to the 'private' directory.
DB_PATH = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', 'Private', 'restaurant.db'))

def clear_marketing_emails(specific_email=None):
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

        if specific_email:
            # Execute the DELETE query for a specific row
            cursor.execute("DELETE FROM marketing_emails WHERE email = ?;", (specific_email,))
            deleted_count = cursor.rowcount
            if deleted_count > 0:
                print(f"✅ Successfully deleted {deleted_count} row(s) for email '{specific_email}'.")
            else:
                print(f"⚠️ No record found for email '{specific_email}'.")
        else:
            # Execute the DELETE query for ALL rows
            cursor.execute("DELETE FROM marketing_emails;")
            deleted_count = cursor.rowcount
            print(f"✅ Successfully deleted ALL {deleted_count} rows from the 'marketing_emails' table.")
        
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
    print("⚠️ Database Deletion Tool: marketing_emails")
    try:
        choice = input("Enter 'all' to delete everything, 'specific' for a single row (or 'y' for quick delete all): ").strip().lower()
        
        if choice == 'all':
            confirm = input("Are you SURE you want to permanently delete ALL emails? (y/n): ").strip().lower()
            if confirm == 'y':
                clear_marketing_emails()
            else:
                print("Operation cancelled. Nothing was deleted.")
        elif choice == 'y':
            # Support for the automated reset_restaurant_settings.py script
            clear_marketing_emails()
        elif choice == 'specific':
            target = input("Enter the specific email to delete: ").strip()
            if target:
                clear_marketing_emails(target)
            else:
                print("No email provided. Operation cancelled.")
        else:
            print("Invalid choice. Operation cancelled. Nothing was deleted.")
    except EOFError:
        print("\nOperation aborted.")