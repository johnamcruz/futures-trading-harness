'use strict';

/**
 * The runner's transcripts of runs that read the reviewers' words (the end-of-day run: the trade-reviewer's output, its
 * journal reads and its lessons), kept where no trading run can read them: <FTH_HOME>/private/, outside the logs the
 * Claude Code, Qwen Code and opencode grants read (`<home>/logs/`; install.js, autotrader.js claudeTools, opencode.js).
 * The grants are never narrowed by file: opencode checks a file's parent directory, so a file-level key breaks the read.
 * The files the harness's readers need stay where they are (logs/cycles-<day>.jsonl, the trade and manage cycles'
 * records, logs/cycles/<day>/<time>-eod.json with its summary, prompt and context); only the raw transcript moves. A
 * person reads the private files from a terminal.
 *
 *   keepsPrivate(action)                          true for a run whose transcript is kept private ('eod')
 *   privateDir(home)                              <home>/private
 *   privateCycleFile(home, file)                  where the private copy of a cycle record `file` (under <home>/logs/cycles/) lives
 *   appendPrivate(home, name, text)               append to <home>/private/<name>; best effort, never throws
 *   MOVED                                         what the cycle record's transcript says instead
 */

const fs = require('fs');
const path = require('path');

const MOVED = 'the transcript of this run is kept in <home>/private/ (not in the logs the trading runs read)';
const keepsPrivate = action => action === 'eod';
const privateDir = home => path.join(home, 'private');
const privateCycleFile = (home, file) => path.join(privateDir(home), path.relative(path.join(home, 'logs'), file));

function appendPrivate(home, name, text) {
  try {
    fs.mkdirSync(privateDir(home), { recursive: true, mode: 0o700 });
    fs.appendFileSync(path.join(privateDir(home), name), text, { mode: 0o600 });
    return true;
  } catch (_err) {
    return false;
  }
}

module.exports = { MOVED, keepsPrivate, privateDir, privateCycleFile, appendPrivate };
