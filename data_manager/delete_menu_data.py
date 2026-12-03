import sqlite3
import os
import json
import shutil

# Define the paths
DB_PATH = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', 'private', 'restaurant.db'))
MENU_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', 'public', 'assets', 'menu'))

def reset_menu_data():
    print("\n🍽️  Resetting Menu Data...")
    
    # 1. Reset Database sections
    if not os.path.exists(DB_PATH):
        print(f"❌ Error: Database not found at {DB_PATH}")
    else:
        conn = None
        try:
            conn = sqlite3.connect(DB_PATH)
            cursor = conn.cursor()
            # Default menu category
            default_sections = [{"id": "default", "name": "Nos Plats"}]
            cursor.execute("INSERT OR REPLACE INTO config_store (key, value) VALUES (?, ?)", 
                           ("menu_sections", json.dumps(default_sections, ensure_ascii=False)))
            conn.commit()
            print("✅ Database: 'menu_sections' reset to default.")
        except sqlite3.Error as e:
            print(f"❌ Database Error: {e}")
        finally:
            if conn:
                conn.close()

    # 2. Delete Menu Image/Text Files
    if os.path.exists(MENU_DIR):
        try:
            # Remove all plate directories inside the menu folder
            deleted_count = 0
            for item in os.listdir(MENU_DIR):
                item_path = os.path.join(MENU_DIR, item)
                if os.path.isdir(item_path) and item.startswith("plate"):
                    shutil.rmtree(item_path)
                    deleted_count += 1
            print(f"✅ Files: {deleted_count} plate folder(s) and images have been deleted.")
        except Exception as e:
            print(f"❌ File System Error: {e}")
    else:
        print("⚠️ Files: Menu directory not found, skipping file deletion.")

if __name__ == "__main__":
    print("⚠️ Database & File Deletion Tool: Menu (Plates and Sections)")
    try:
        # We only need a simple 'y' check here
        choice = input("Enter 'y' to permanently delete ALL menu plates and reset sections (or any other key to cancel): ").strip().lower()
        if choice == 'y':
            reset_menu_data()
        else:
            print("Operation cancelled. Nothing was deleted.")
    except EOFError:
        print("\nOperation aborted.")