"""Compte les tests des rapports JUnit XML et l'écrit dans le résumé de l'exécution GitHub.

Usage : python test_summary.py "Titre" 'motif/des/rapports/*.xml'
Échoue si aucun test n'est trouvé : un job vert sans test exécuté serait trompeur.
"""
import glob
import os
import sys
import xml.etree.ElementTree as ET


def main() -> int:
    title, pattern = sys.argv[1], sys.argv[2]
    cases = [case for path in sorted(glob.glob(pattern)) for case in ET.parse(path).iter("testcase")]
    failed = sum(1 for c in cases if c.find("failure") is not None or c.find("error") is not None)
    skipped = sum(1 for c in cases if c.find("skipped") is not None)
    passed = len(cases) - failed - skipped
    text = (f"### {title}\n\n| Tests | Réussis | Échecs | Ignorés |\n|---:|---:|---:|---:|\n"
            f"| {len(cases)} | {passed} | {failed} | {skipped} |\n")
    print(f"{title} : {len(cases)} tests, {passed} réussis, {failed} échecs, {skipped} ignorés")
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as out:
            out.write(text)
    return 0 if cases else 1


if __name__ == "__main__":
    sys.exit(main())
