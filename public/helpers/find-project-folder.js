// Runs as a Node child process (the app's own executable with ELECTRON_RUN_AS_NODE). Extension
// code is sandboxed and cannot use `fs`, so this helper looks up a Paratext project's folder on disk
// from its project id (the Paratext GUID).
//
// TODO: replace with a supported Platform.Bible API once one exists. The folder logic below mirrors
// paranext-core's c-sharp/Projects/LocalParatextProjects.cs and must stay in sync with it.
//
// Usage: run with the project id as the only argument. Prints one JSON object to stdout:
//   { projectsRoot, folderName, projectPath, tempDir } when found, or { error } when not.
// tempDir is the OS temp folder, which extension code also cannot look up.

const fs = require('fs');
const os = require('os');
const path = require('path');

const PROJECTS_BY_ID_DIR_NAME = '_projectsById';

function getProjectRootFolder() {
  const override = process.env.PLATFORM_BIBLE_PROJECT_ROOT_FOLDER;
  if (override && override.trim()) return override;
  return path.join(os.homedir(), '.platform.bible', 'projects', 'Paratext 9 Projects');
}

function readGuid(projectPath) {
  try {
    const settings = fs.readFileSync(path.join(projectPath, 'Settings.xml'), 'utf8');
    const match = /<Guid>\s*([^<\s]+)\s*<\/Guid>/i.exec(settings);
    return match ? match[1] : undefined;
  } catch {
    return undefined;
  }
}

function findInContainer(container, projectId) {
  let entries;
  try {
    entries = fs.readdirSync(container, { withFileTypes: true });
  } catch {
    return undefined;
  }
  const wanted = projectId.toLowerCase();
  const match = entries.find(
    (entry) =>
      entry.isDirectory() && readGuid(path.join(container, entry.name))?.toLowerCase() === wanted,
  );
  return match ? { projectsRoot: container, folderName: match.name } : undefined;
}

function findProjectFolder(projectId) {
  const root = getProjectRootFolder();
  const found =
    findInContainer(root, projectId) ??
    findInContainer(path.join(root, PROJECTS_BY_ID_DIR_NAME), projectId);
  if (!found) return { error: `No project with id ${projectId} found under ${root}` };
  return {
    ...found,
    projectPath: path.join(found.projectsRoot, found.folderName),
    tempDir: os.tmpdir(),
  };
}

const projectId = process.argv[2];
const result = projectId ? findProjectFolder(projectId) : { error: 'No project id given' };
process.stdout.write(`${JSON.stringify(result)}\n`);
