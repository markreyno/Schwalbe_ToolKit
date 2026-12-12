"""Start the shared inventory service. Run from the repo root: python python/run_inventory.py"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from inventory.app import main

if __name__ == "__main__":
    main()
