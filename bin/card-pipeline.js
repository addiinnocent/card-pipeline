#!/usr/bin/env node
// The command is TypeScript, and so is the game file it loads — tsx runs both.
import { register } from 'tsx/esm/api';

register();
await import('../src/cli.ts');
