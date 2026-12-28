// Only reviewed, self-contained preferences that need no nested route.
const panels = [
  ["raccoon-gmail", "Gmail", "Google OAuth"],
  ["raccoon-youtube", "YouTube", "Local Google exports"],
  ["raccoon-transcripts", "Video Transcripts", "Supadata API key"],
  ["raccoon-calendar", "Google Calendar", "Google OAuth"],
] as const;

export function installed<T extends { readonly name: string }>(
  sections: readonly T[],
) {
  return panels.flatMap(([name, title, auth]) => {
    const found = sections.filter((section) => section.name === name);
    return found.length === 1
      ? [{ name, title, auth, section: found[0]! }]
      : [];
  });
}
