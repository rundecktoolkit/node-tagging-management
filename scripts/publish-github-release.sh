#!/usr/bin/env bash
set -euo pipefail

VERSION="${1:-1.0.0}"
ARTIFACT="build/libs/node-tagging-management-${VERSION}.jar"
NOTES_FILE="docs/release-notes-v${VERSION}.md"
TAG="v${VERSION}"

if ! command -v gh >/dev/null 2>&1; then
  echo "GitHub CLI (gh) is required."
  exit 1
fi

if [[ ! -f "${ARTIFACT}" ]]; then
  echo "Artifact not found: ${ARTIFACT}"
  exit 1
fi

if [[ ! -f "${NOTES_FILE}" ]]; then
  echo "Release notes not found: ${NOTES_FILE}"
  exit 1
fi

gh release create "${TAG}" "${ARTIFACT}" \
  --title "${TAG}" \
  --notes-file "${NOTES_FILE}"
