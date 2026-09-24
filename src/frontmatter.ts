export type ParsedFrontmatter = {
  data: Record<string, unknown>;
  body: string;
};

const DELIMITER = "---";

export class FrontmatterError extends Error {}

function unquote(value: string): string {
  const trimmed = value.trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

/**
 * Parses a deliberately restricted YAML-frontmatter subset: scalar string
 * values, one level of nested mapping, and lists of scalar strings under a
 * nested key (exactly the shape reviewer definitions need: `name`,
 * `description`, and `when.<category>: string[]`). This is not a general
 * YAML parser on purpose — a hand-rolled parser scoped to this exact shape
 * avoids taking on a full YAML dependency (and its parsing-surface risk)
 * for a handful of flat lists, matching this repo's dependency-free stance
 * (see pi-extension.ts).
 */
export function parseFrontmatter(source: string): ParsedFrontmatter {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  if (lines[0]?.trim() !== DELIMITER) {
    throw new FrontmatterError("file must start with a `---` frontmatter block");
  }
  const endIndex = lines.findIndex((l, i) => i > 0 && l.trim() === DELIMITER);
  if (endIndex === -1) {
    throw new FrontmatterError("frontmatter block is not closed with a trailing `---`");
  }

  const fmLines = lines.slice(1, endIndex);
  const body = lines
    .slice(endIndex + 1)
    .join("\n")
    .replace(/^\n+/, "");

  const data: Record<string, unknown> = {};
  let nestedTarget: Record<string, unknown> | null = null;
  let listTarget: string[] | null = null;

  for (const raw of fmLines) {
    if (!raw.trim() || raw.trim().startsWith("#")) continue;
    const indent = raw.match(/^ */)?.[0].length ?? 0;
    const trimmed = raw.trim();

    const listItemMatch = trimmed.match(/^-\s+(.+)$/);
    if (listItemMatch && listItemMatch[1] !== undefined) {
      if (!listTarget) {
        throw new FrontmatterError(`unexpected list item outside of a list: "${trimmed}"`);
      }
      listTarget.push(unquote(listItemMatch[1]));
      continue;
    }

    const keyMatch = trimmed.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!keyMatch || keyMatch[1] === undefined || keyMatch[2] === undefined) {
      throw new FrontmatterError(`could not parse frontmatter line: "${raw}"`);
    }
    const key = keyMatch[1];
    const valuePart = keyMatch[2];

    if (indent === 0) {
      listTarget = null;
      if (valuePart) {
        data[key] = unquote(valuePart);
        nestedTarget = null;
      } else {
        nestedTarget = {};
        data[key] = nestedTarget;
      }
      continue;
    }

    if (nestedTarget) {
      if (valuePart) {
        nestedTarget[key] = unquote(valuePart);
        listTarget = null;
      } else {
        const list: string[] = [];
        nestedTarget[key] = list;
        listTarget = list;
      }
      continue;
    }

    throw new FrontmatterError(`unexpected indentation for line: "${raw}"`);
  }

  return { data, body };
}
