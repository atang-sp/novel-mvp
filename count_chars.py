import argparse
from pathlib import Path

parser = argparse.ArgumentParser(description="Count total and visible characters in a text file.")
parser.add_argument(
    "path",
    nargs="?",
    type=Path,
    default=Path(__file__).resolve().with_name("serial_quality_output.md"),
    help="Text file to count (defaults to serial_quality_output.md beside this script).",
)
args = parser.parse_args()
text = args.path.read_text(encoding="utf-8")

print(f"Total characters (including whitespace): {len(text)}")
print(f"Total visible characters (no whitespace): {sum(not char.isspace() for char in text)}")
