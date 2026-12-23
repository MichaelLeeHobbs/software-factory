#!/usr/bin/env node
// The fake twg as a command (SWF_TWG). What it answers is fake-twg-call.mjs.
import { fakeTwg } from './fake-twg-call.mjs';

const { status, signal, stdout, stderr } = fakeTwg(process.argv.slice(2), process.env);
process.stdout.write(stdout);
process.stderr.write(stderr);
if (signal) process.kill(process.pid, signal);
process.exitCode = status;
