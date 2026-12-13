import pathlib
import unittest


class PipelineBoundaryTest(unittest.TestCase):
    def test_pipeline_isolated_from_npm_workspaces(self) -> None:
        root = pathlib.Path(__file__).resolve().parents[3]
        package_json = (root / "package.json").read_text(encoding="utf-8")
        self.assertNotIn("data-pipeline", package_json)

    def test_gitignore_excludes_raw_and_cache_dirs(self) -> None:
        root = pathlib.Path(__file__).resolve().parents[3]
        gitignore = (root / ".gitignore").read_text(encoding="utf-8")
        for entry in (
            "tools/data-pipeline/raw/",
            "tools/data-pipeline/cache/",
            "tools/data-pipeline/output/",
            "tools/data-pipeline/tmp/",
            ".venv/",
        ):
            self.assertIn(entry, gitignore)


if __name__ == "__main__":
    unittest.main()
