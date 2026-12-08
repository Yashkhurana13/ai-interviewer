import { hash, argon2id } from 'argon2';

// Read from a pipe so the password is absent from command arguments and shell history.
if (process.stdin.isTTY) {
  console.error('Pipe a password to this script. See README.md for a hidden-input command.');
  process.exitCode = 1;
} else {
  process.stdin.setEncoding('utf8');
  let password = '';
  for await (const chunk of process.stdin) {
    password += chunk;
    if (password.length > 1024) throw new Error('Use a password of at most 1024 characters.');
  }
  if (!password.length) throw new Error('Supply a non-empty password through standard input.');
  console.log(await hash(password, { type: argon2id }));
}
