import sqlite3
import os
from datetime import datetime

# Define the path to the database. 
# This assumes the script is placed in the root folder, next to the 'private' directory.
DB_PATH = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', 'Private', 'restaurant.db'))

def clear_metrics():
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

        # 1. Execute the UPDATE query to reset total global metrics ('main') to 0/empty
        cursor.execute("""
            UPDATE metrics 
            SET totalPageViews = 0, 
                sessionCount = 0, 
                totalTimeSeconds = 0, 
                pagesViewed = '{}', 
                totalClicks = '{}' 
            WHERE id = 'main';
        """)
        
        # 2. Delete all daily historical rows (everything except 'main' and 'today')
        today = datetime.utcnow().strftime('%Y-%m-%d')
        cursor.execute("DELETE FROM metrics WHERE id != 'main' AND id != ?;", (today,))
        deleted_days = cursor.rowcount
        
        print(f"✅ Successfully reset all global metrics to zero.")
        print(f"✅ Deleted {deleted_days} daily tracking record(s) (kept today's data).")
        print("Live tracking will continue and update today's row without interruption.")
        
        # Commit the changes to permanently save the reset
        conn.commit()
        
        # Optional: Vacuum to reclaim unused disk space
        cursor.execute("VACUUM;")
        
    except sqlite3.Error as e:
        print(f"❌ An error occurred with the database: {e}")
    finally:
        # Always close the connection
        if conn:
            conn.close()

if __name__ == "__main__":
    print("⚠️ Database Reset Tool: metrics")
    try:
        # We only need a simple 'y' check here since we are resetting the whole table logic
        choice = input("Enter 'y' to permanently reset ALL metrics and wipe daily history (or any other key to cancel): ").strip().lower()
        
        if choice == 'y':
            clear_metrics()
        else:
            print("Operation cancelled. Nothing was reset.")
    except EOFError:
        print("\nOperation aborted.")