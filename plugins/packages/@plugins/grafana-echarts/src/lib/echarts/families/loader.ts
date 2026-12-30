export function familyLoader(fetchModule: () => Promise<{ register(): void }>) {
  return () => fetchModule().then((module) => module.register());
}
