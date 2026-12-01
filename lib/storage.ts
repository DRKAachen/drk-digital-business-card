import {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
  ListObjectsV2Command,
  GetObjectCommand,
} from '@aws-sdk/client-s3'

/**
 * S3-compatible storage client.
 *
 * Targets Hetzner Object Storage (Ceph/RadosGW) by default. Two Hetzner
 * quirks are handled here:
 *  - Checksums must be WHEN_REQUIRED: AWS SDK v3 (>=3.729 / "v2.23+" CLI)
 *    sends default integrity checksums that Hetzner rejects with misleading
 *    SignatureDoesNotMatch / InvalidArgument errors.
 *  - Per-object ACLs are disabled on Hetzner, so no upload here sends an ACL;
 *    public access is granted via a bucket-level policy instead.
 *
 * forcePathStyle stays on: it works for both Hetzner and Garage.
 */
const s3 = new S3Client({
  region: process.env.S3_REGION || 'fsn1',
  endpoint: process.env.S3_ENDPOINT,
  credentials: {
    accessKeyId: process.env.S3_ACCESS_KEY!,
    secretAccessKey: process.env.S3_SECRET_KEY!,
  },
  forcePathStyle: true,
  requestChecksumCalculation: 'WHEN_REQUIRED',
  responseChecksumValidation: 'WHEN_REQUIRED',
})

const BUCKET = process.env.S3_BUCKET || 'photos'

/**
 * Uploads a file to the photos bucket under the given key.
 *
 * Photo keys carry a random suffix per upload (see buildPhotoKey), so a key
 * never changes content once written. That makes it safe — and necessary — to
 * cache aggressively: the URL changes whenever the photo does, and browsers
 * would otherwise keep serving a stale picture from their heuristic cache.
 */
export async function uploadPhoto(
  key: string,
  body: Buffer,
  contentType: string,
): Promise<void> {
  await s3.send(
    new PutObjectCommand({
      Bucket: BUCKET,
      Key: key,
      Body: body,
      ContentType: contentType,
      CacheControl: 'public, max-age=31536000, immutable',
    }),
  )
}

/** Deletes a single object by key from the photos bucket. */
export async function deletePhoto(key: string): Promise<void> {
  await s3.send(
    new DeleteObjectCommand({
      Bucket: BUCKET,
      Key: key,
    }),
  )
}

/**
 * Deletes all objects under a user's folder prefix.
 * Used during account deletion (DSGVO Art. 17) to remove orphaned uploads.
 */
export async function deleteUserPhotos(userId: string): Promise<void> {
  const listed = await s3.send(
    new ListObjectsV2Command({
      Bucket: BUCKET,
      Prefix: `${userId}/`,
    }),
  )

  if (listed.Contents) {
    for (const obj of listed.Contents) {
      if (obj.Key) {
        await deletePhoto(obj.Key)
      }
    }
  }
}

/** Loads a stored photo by key so it can be re-used in authenticated flows. */
export async function getPhoto(key: string): Promise<{
  body: Buffer
  contentType: string
}> {
  const response = await s3.send(
    new GetObjectCommand({
      Bucket: BUCKET,
      Key: key,
    }),
  )

  if (!response.Body) {
    throw new Error('Foto nicht gefunden.')
  }

  const bytes = await response.Body.transformToByteArray()

  return {
    body: Buffer.from(bytes),
    contentType: response.ContentType || 'image/jpeg',
  }
}

/** Builds the public URL for a given storage key. */
export function getPublicPhotoUrl(key: string): string {
  return `${process.env.NEXT_PUBLIC_S3_PUBLIC_URL}/${key}`
}
