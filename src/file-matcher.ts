/**
 * Converts a restricted glob subset (`*`, `**`, `?`, literal path segments)
 * into a RegExp anchored to the whole path — gitignore-style directory
 * wildcards, not full extglob/brace-expansion, which reviewer globs never
 * need.
 */
export function globToRegExp(glob: string): RegExp {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*") {
      if (glob[i + 1] === "*") {
        i++;
        if (glob[i + 1] === "/") {
          re += "(?:.*/)?";
          i++;
        } else {
          re += ".*";
        }
      } else {
        re += "[^/]*";
      }
    } else if (c === "?") {
      re += "[^/]";
    } else if (c !== undefined && ".+^${}()|[]\\".includes(c)) {
      re += "\\" + c;
    } else if (c !== undefined) {
      re += c;
    }
  }
  return new RegExp(`^${re}$`);
}

export function matchesGlob(path: string, globs: string[]): boolean {
  return globs.some((g) => globToRegExp(g).test(path));
}

// Deliberately small: only languages a reviewer definition has actually
// needed so far. Extend when a new `when.lang` value needs it.
const EXTENSION_LANG_MAP: Record<string, string> = {
  ".java": "java",
  ".ts": "typescript",
  ".tsx": "typescript",
  ".js": "javascript",
  ".jsx": "javascript",
  ".py": "python",
  ".rb": "ruby",
  ".go": "go",
  ".rs": "rust",
  ".md": "markdown",
  ".yml": "yaml",
  ".yaml": "yaml",
};

export const SUPPORTED_LANGUAGES = [...new Set(Object.values(EXTENSION_LANG_MAP))];

export function isSupportedLanguage(lang: string): boolean {
  return SUPPORTED_LANGUAGES.includes(lang);
}

export function detectLang(path: string): string | undefined {
  const ext = path.match(/\.[a-zA-Z0-9]+$/)?.[0];
  return ext ? EXTENSION_LANG_MAP[ext.toLowerCase()] : undefined;
}

export type DiffStatus = "added" | "modified" | "deleted" | "renamed";
export const ALLOWED_DIFF_STATUSES: DiffStatus[] = ["added", "modified", "deleted", "renamed"];

export type ReviewerWhen = {
  glob?: string[];
  lang?: string[];
  contains?: string[];
  diffStatus?: DiffStatus[];
};

export type FileContext = {
  path: string;
  status: DiffStatus;
  /** This file's own diff hunk text (or full content), used for the `contains` check. */
  diffText: string;
};

/**
 * A file matches when every filter category the reviewer declared is
 * satisfied (AND across categories); within a category, any listed value
 * is enough (OR within a category). Categories the reviewer didn't declare
 * are not constraints — they pass by default.
 */
export function reviewerMatchesFile(when: ReviewerWhen, file: FileContext): boolean {
  if (when.glob && !matchesGlob(file.path, when.glob)) return false;

  if (when.lang) {
    const lang = detectLang(file.path);
    if (!lang || !when.lang.includes(lang)) return false;
  }

  if (when.contains && !when.contains.some((needle) => file.diffText.includes(needle))) return false;

  if (when.diffStatus && !when.diffStatus.includes(file.status)) return false;

  return true;
}
