import sqlite3
import os

# Define the path to the database. 
DB_PATH = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', 'private', 'restaurant.db'))

def clear_cc_orders(specific_id=None):
    if not os.path.exists(DB_PATH):
        print(f"❌ Error: Database not found at {DB_PATH}")
        return

    conn = None
    try:
        conn = sqlite3.connect(DB_PATH)
        cursor = conn.cursor()

        if specific_id:
            # Execute the DELETE query for a specific order
            cursor.execute("DELETE FROM click_collect_orders WHERE id = ?;", (specific_id,))
            deleted = cursor.rowcount
            if deleted > 0:
                print(f"✅ Successfully deleted {deleted} row(s) for Order ID '{specific_id}'.")
            else:
                print(f"⚠️ No record found for Order ID '{specific_id}'.")
        else:
            # Execute the DELETE query for ALL orders
            cursor.execute("DELETE FROM click_collect_orders;")
            deleted = cursor.rowcount
            print(f"✅ Successfully deleted ALL {deleted} rows from the 'click_collect_orders' table.")
        
        conn.commit()
        cursor.execute("VACUUM;")
        
    except sqlite3.Error as e:
        print(f"❌ An error occurred with the database: {e}")
    finally:
        if conn:
            conn.close()

if __name__ == "__main__":
    print("⚠️ Database Deletion Tool: click_collect_orders")
    try:
        choice = input("Enter 'all' to delete everything, 'specific' for a single row (or 'y' for quick delete all): ").strip().lower()
        
        if choice == 'all':
            confirm = input("Are you SURE you want to permanently delete ALL Click & Collect orders? (y/n): ").strip().lower()
            if confirm == 'y':
                clear_cc_orders()
            else:
                print("Operation cancelled.")
        elif choice == 'y':
            # Support for the automated reset script
            clear_cc_orders()
        elif choice == 'specific':
            target = input("Enter the specific Order ID to delete (e.g., CC-12345): ").strip()
            if target:
                clear_cc_orders(target)
            else:
                print("No Order ID provided.")
        else:
            print("Invalid choice. Operation cancelled.")
    except EOFError:
        print("\nOperation aborted.")