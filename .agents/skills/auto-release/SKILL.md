---
name: auto-release-workflow
description: >-
  Use this skill when the user asks to summarize progress, commit changes, create a PR/MR, 
  review, fix issues, merge, tag a release, and deploy the application.
---

# Auto Release Workflow

This skill automates the end-to-end process of committing changes, creating a Pull Request (or Merge Request), self-reviewing the code, fixing any issues, merging, creating a release tag, and deploying.

## Prerequisites
- The system must have `git` configured.
- The system should ideally have `gh` (GitHub CLI) installed and authenticated, or you should be able to create PRs via standard git push and URL outputs if `gh` is unavailable.
- Ensure all tests and linting pass before merging.

## Steps

### 1. Summarize Progress & Commit
1. Check current changes: `git status` and `git diff`.
2. Generate a concise and meaningful summary of the work done.
3. If on `main`, create a new branch: `git checkout -b feature/auto-release-<timestamp>`
4. Add all changes: `git add .`
5. Commit changes: `git commit -m "feat/fix: <your summary>"`

### 2. Submit PR / MR
1. Push the branch to the remote repository: `git push -u origin HEAD`
2. Create the Pull Request using GitHub CLI:
   ```bash
   gh pr create --title "feat/fix: <summary>" --body "This PR was automatically created by the auto-release skill. It includes: ..."
   ```
   *(If `gh` is not installed, output the PR creation URL provided by the `git push` output so the user can click it, or try to use an API if appropriate).*

### 3. Review and Fix
1. As the agent, review the PR diff carefully. You can use `gh pr diff` or `git diff main...HEAD`.
2. Look for logical errors, linting issues (run `npm run lint` or equivalent), and test failures (`npm test`).
3. **If issues are found**:
   - Make the necessary file modifications.
   - Run `git add .` and `git commit -m "fix: address review feedback"`
   - Run `git push`
   - Repeat the review step until there are no issues.
4. **If no issues are found**, proceed to the next step.

### 3.5. Verify CI
1. Wait for all CI checks to pass on the PR:
   ```bash
   gh pr checks --watch
   ```
2. If any check fails, do NOT proceed to merge. Fix the issue first.
3. For manual releases on main, verify the latest CI run:
   ```bash
   bash scripts/check-ci-gate.sh
   ```
   Only proceed if the script exits 0.

### 4. Merge
1. Merge the PR using the CLI:
   ```bash
   gh pr merge --merge --delete-branch
   ```
2. Checkout the main branch and pull the latest changes:
   ```bash
   git checkout main
   git pull origin main
   ```

### 5. Tag Release and Deploy
1. Determine the next version number (e.g., bump patch version like `v1.0.1`). Check existing tags using `git tag --list`.
2. Create the tag:
   ```bash
   git tag -a <version> -m "Release <version>"
   ```
3. Push the tag to remote:
   ```bash
   git push origin <version>
   ```
4. **Deploy**:
   - If the project uses auto-deployment on tags/main branch (e.g., Vercel, Netlify), verifying the push was successful is enough.
   - Alternatively, trigger a manual deploy if a specific command is provided (e.g., `vercel --prod` or `npm run deploy`).
5. Summarize the successful release process for the user.
