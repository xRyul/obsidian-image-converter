import { describe, it, expect } from 'vitest';
import { extensionForFormat, extensionMatchesFormat, processedImageName } from '../../../src/utils/imageExtension';

describe('extensionForFormat', () => {
  it.each([
    ['JPEG', 'jpg'],
    ['jpeg', 'jpg'],
    ['jpg', 'jpg'],
    ['WEBP', 'webp'],
    ['PNG', 'png'],
    ['AVIF', 'avif'],
    ['PNGQUANT', 'png'],
  ])('Given the format %s, Then images in it are saved as .%s (#330: JPEG is .jpg everywhere)', (format, extension) => {
    expect(extensionForFormat(format)).toBe(extension);
  });
});

describe('extensionMatchesFormat', () => {
  it.each([
    ['jpeg', 'jpg', true],
    ['jpg', 'jpg', true],
    ['JPEG', 'jpg', true],
    ['jpg', 'JPEG', true],
    ['webp', 'webp', true],
    ['png', 'jpg', false],
    ['jpeg', 'webp', false],
  ])('Given an image with the extension %s and the target %s, Then it is already in that format: %s', (extension, format, expected) => {
    expect(extensionMatchesFormat(extension, format)).toBe(expected);
  });
});

describe('processedImageName', () => {
  it.each([
    ['a.png', 'png', 'JPEG', 'a.jpg'],
    ['a.png', 'png', 'jpg', 'a.jpg'],
    ['a.jpeg', 'jpeg', 'WEBP', 'a.webp'],
    ['a.jpg', 'jpg', 'PNGQUANT', 'a.png'],
    ['my.photo.png', 'png', 'WEBP', 'my.photo.webp'],
  ])('Given %s (.%s), When it is converted to %s, Then it is named %s', (name, extension, format, expected) => {
    expect(processedImageName(name, extension, format)).toBe(expected);
  });

  it.each([
    ['photo.jpeg', 'jpeg', 'JPEG'],
    ['photo.jpeg', 'jpeg', 'jpg'],
    ['X.JPG', 'JPG', 'JPEG'],
    ['shot.PNG', 'PNG', 'PNGQUANT'],
    ['a.webp', 'webp', 'WEBP'],
    ['a.png', 'png', 'ORIGINAL'],
    ['a.png', 'png', 'NONE'],
  ])('Given %s, When it is saved as %s, Then it keeps its name: the format does not change', (name, extension, format) => {
    expect(processedImageName(name, extension, format)).toBe(name);
  });
});
