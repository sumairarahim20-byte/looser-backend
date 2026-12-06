import { v2 as cloudinary } from 'cloudinary';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { env, hasCloudinary } from '../config/env.js';

export const LOCAL_UPLOADS_DIR = path.resolve(process.cwd(), 'backend/uploads');

if (hasCloudinary) {
  cloudinary.config({
    cloud_name: env.cloudinaryCloudName,
    api_key: env.cloudinaryApiKey,
    api_secret: env.cloudinaryApiSecret,
  });
}

const MIME_TO_EXT = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'application/pdf': '.pdf',
};

export async function uploadProviderDocument(file) {
  const safeExt = MIME_TO_EXT[file.mimetype] || '.bin';
  const docId = crypto.randomBytes(12).toString('hex');
  const uploadedAt = new Date().toISOString();

  if (hasCloudinary) {
    const result = await new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        {
          folder: 'sahulat/provider-docs',
          resource_type: file.mimetype === 'application/pdf' ? 'raw' : 'image',
        },
        (error, res) => {
          if (error || !res) {
            reject(error || new Error('Cloudinary upload failed'));
            return;
          }
          resolve({ secure_url: res.secure_url, public_id: res.public_id });
        }
      );
      stream.end(file.buffer);
    });

    return {
      _id: docId,
      url: result.secure_url,
      publicId: result.public_id,
      originalName: path.basename(file.originalname),
      mimeType: file.mimetype,
      uploadedAt,
    };
  }

  fs.mkdirSync(LOCAL_UPLOADS_DIR, { recursive: true });
  const filename = `${crypto.randomUUID()}${safeExt}`;
  const targetPath = path.resolve(LOCAL_UPLOADS_DIR, filename);
  if (!targetPath.startsWith(LOCAL_UPLOADS_DIR + path.sep)) {
    throw new Error('Invalid upload path.');
  }
  fs.writeFileSync(targetPath, file.buffer);

  return {
    _id: docId,
    url: `/api/uploads/${filename}`,
    originalName: path.basename(file.originalname),
    mimeType: file.mimetype,
    uploadedAt,
  };
}
