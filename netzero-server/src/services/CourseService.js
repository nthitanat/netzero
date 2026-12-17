const CourseImage = require('../models/CourseImage');
const imageStorage = require('../adapters/courseImageStorage');
const { withDatabaseRead } = require('../config/database');
const { applicationError } = require('../errors/applicationError');

// K14: an image is public only while its course is, so a hidden, unpublished or archived-community
// course answers 404 here at once. The model applies the same visibility predicate as the lists.
async function getPublicImage({ courseId, imageId }, context) {
  return withDatabaseRead(async (tx) => {
    const image = await CourseImage.findPublic({ courseId, imageId }, { tx });
    if (!image) throw applicationError('NOT_FOUND', 'Image not found');
    return {
      filePath: imageStorage.resolveStoragePath(image.relativePath),
      mimetype: image.mimetype,
      version: image.version
    };
  }, context);
}

module.exports = { getPublicImage };
