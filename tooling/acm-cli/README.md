# acm-cli

> Command-line linter and governance parser for the **Assumptions & Constraints Manifest (ACM v1.2)** specification.

## Installation

```bash
# Global install
npm install -g acm-cli

# Or run on demand via npx
npx acm-cli validate --file .acm.md
```

## Usage

### Validate a File
```bash
acm-cli validate --file ./path/to/ACM.md
```

### Validate a Pull Request Body
```bash
acm-cli validate --pr-body "$PR_BODY"
```

### Create a Manifest Interactively
```bash
# Walk through a short Q&A wizard and write .acm.md
acm-cli init

# Custom output path, overwrite without prompting, or print to stdout
acm-cli init -o docs/ACM.md --force
acm-cli init --stdout
```

The wizard enforces ACM proof obligations (`guaranteed` needs `evidence`, `conditional` needs `conditions`) and the risk floors inline, and validates the result before writing. It requires an interactive terminal; in CI or non-TTY hooks it exits `1` with instructions.

### Pre-commit Fallback
```bash
# If no ACM block exists (TTY only), offer to launch the wizard and write .acm.md
acm-cli validate --file .acm.md --interactive
```
The wizard is only offered for a *missing* block, never for malformed or duplicate delimiters.

## Programmatic API

```typescript
import { parseAndValidateACM, extractACMBlock } from 'acm-cli';

const { content, error } = extractACMBlock(prBodyString);
if (content) {
  const result = parseAndValidateACM(content);
  console.log(result.isValid, result.frontmatter?.risk_level);
}
```

## License
MIT