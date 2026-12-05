'use strict';

/**
 * The runner's records of runs that read the reviewers' words (the end-of-day run: the trade-reviewer's output, its journal
 * reads and its lessons), kept under <FTH_HOME>/private/: under no Read grant (the Claude Code, Qwen Code and opencode grants
 * read `<home>/logs/`; install.js, autotrader.js claudeTools, opencode.js), so no trading run of those harnesses reads them.
 * Codex's shell is not gated and can read them. The grants are never narrowed by file: opencode checks a file's parent
 * directory, so a file-level key breaks the read. What the harness's readers need stays in logs/ (the cycles index, the trade and
 * manage cycles' records, the -eod.json record with its summary, prompt and context); only the raw transcript, the live stream
 * and the end-of-day result line's reason (its outcome word stays) move. Files written before this existed are not migrated.
 * A person reads the private files from a terminal.
 *
 *   keepsPrivate(action)                          true for a run whose transcript is kept private ('eod')
 *   privateDir(home)                              <home>/private
 *   privateCycleFile(home, file)                  where the private copy of a cycle record `file` (under <home>/logs/) lives
 *   appendPrivate(home, name, text)               append to <home>/private/<name>; best effort, never throws
 *   writePrivate(home, file, text)                write a file under <home>/private/; best effort, never throws
 *   outcomeLine(line)                             'CYCLE RESULT: <outcome word>' of a result line (its reason is dropped)
 *   MOVED                                         what the cycle record's transcript says instead
 */

const fs = require('fs');
const path = require('path');

const MOVED = 'the transcript of this run is kept in <home>/private/ (not in the logs the trading runs read)';
const keepsPrivate = action => action === 'eod';
const privateDir = home => path.join(home, 'private');
const privateCycleFile = (home, file) => path.join(privateDir(home), path.relative(path.join(home, 'logs'), file));

// The directory made (or found) with the owner alone: a mode given to mkdir does not change one that exists.
function ensureDir(home, dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(privateDir(home), 0o700);
}

function appendPrivate(home, name, text) {
  try {
    ensureDir(home, privateDir(home));
    fs.appendFileSync(path.join(privateDir(home), name), text, { mode: 0o600 });
    return true;
  } catch (_err) {
    return false;
  }
}

function writePrivate(home, file, text) {
  try {
    ensureDir(home, path.dirname(file));
    fs.writeFileSync(file, text, { mode: 0o600 });
    return true;
  } catch (_err) {
    return false;
  }
}

function outcomeLine(line) {
  const word = require('./autotrader').outcomeOf(line);
  return word ? `CYCLE RESULT: ${word}` : 'CYCLE RESULT: (not shown)';
}

module.exports = { MOVED, keepsPrivate, privateDir, privateCycleFile, appendPrivate, writePrivate, outcomeLine };
