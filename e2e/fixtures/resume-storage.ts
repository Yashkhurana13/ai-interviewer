import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { setTimeout as pollDelay } from 'node:timers/promises';
import { CreateBucketCommand, S3Client } from '@aws-sdk/client-s3';

export async function resumeStorage() {
  try { execFileSync('docker', ['image', 'inspect', 'proto-minio:2025-10-15'], { stdio: 'ignore' }); }
  catch { await promisify(execFile)('docker', ['compose', 'build', 'minio'], { maxBuffer: 16 * 1024 * 1024 }); }
  const name = `proto-resume-${randomUUID()}`, password = randomUUID();
  execFileSync('docker', ['run', '--detach', '--rm', '--name', name, '-e', 'MINIO_ROOT_USER=resume-tests', '-e', `MINIO_ROOT_PASSWORD=${password}`,
    '-p', '127.0.0.1::9000', 'proto-minio:2025-10-15', 'server', '/data'], { stdio: 'pipe' });
  const stop = () => { execFileSync('docker', ['stop', name], { stdio: 'pipe' }); };
  try {
    const port = execFileSync('docker', ['port', name, '9000'], { encoding: 'utf8' }).trim().split(':').at(-1);
    const endpoint = `http://127.0.0.1:${port}`, deadline = Date.now() + 60000;
    for (;;) {
      try { if ((await fetch(endpoint + '/minio/health/ready')).ok) break; } catch { /* bounded readiness */ }
      if (Date.now() >= deadline) throw new Error('Private storage did not become ready.');
      await pollDelay(100);
    }
    const client = new S3Client({ endpoint, region: 'us-east-1', forcePathStyle: true, credentials: { accessKeyId: 'resume-tests', secretAccessKey: password } });
    await client.send(new CreateBucketCommand({ Bucket: 'resumes' }));
    return { client, endpoint, env: { S3_ENDPOINT: endpoint, S3_REGION: 'us-east-1', S3_BUCKET: 'resumes', S3_ACCESS_KEY_ID: 'resume-tests', S3_SECRET_ACCESS_KEY: password },
      dispose() { client.destroy(); stop(); } };
  } catch (error) { stop(); throw error; }
}
