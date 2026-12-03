import sqlite3
import os

# Define the path to the database. 
# This assumes the script is placed in the root folder, next to the 'private' directory.
DB_PATH = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', 'Private', 'restaurant.db'))

def clear_reservations(specific_id=None):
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

        if specific_id:
            # Execute the DELETE query for a specific row based on the reservation ID
            cursor.execute("DELETE FROM reservations WHERE id = ?;", (specific_id,))
            deleted_reservations = cursor.rowcount
            if deleted_reservations > 0:
                print(f"✅ Successfully deleted {deleted_reservations} row(s) for Reservation ID '{specific_id}'.")
            else:
                print(f"⚠️ No record found for Reservation ID '{specific_id}'.")
        else:
            # Execute the DELETE query for ALL reservations
            cursor.execute("DELETE FROM reservations;")
            deleted_reservations = cursor.rowcount
            print(f"✅ Successfully deleted ALL {deleted_reservations} rows from the 'reservations' table.")
        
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
    print("⚠️ Database Deletion Tool: reservations")
    try:
        choice = input("Enter 'all' to delete everything, 'specific' for a single row (or 'y' for quick delete all): ").strip().lower()
        
        if choice == 'all':
            confirm = input("Are you SURE you want to permanently delete ALL reservations? (y/n): ").strip().lower()
            if confirm == 'y':
                clear_reservations()
            else:
                print("Operation cancelled. Nothing was deleted.")
        elif choice == 'y':
            # Support for the automated reset_restaurant_settings.py script
            clear_reservations()
        elif choice == 'specific':
            target = input("Enter the specific Reservation ID to delete: ").strip()
            if target:
                clear_reservations(target)
            else:
                print("No Reservation ID provided. Operation cancelled.")
        else:
            print("Invalid choice. Operation cancelled. Nothing was deleted.")
    except EOFError:
        print("\nOperation aborted.")