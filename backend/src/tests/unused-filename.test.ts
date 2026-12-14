import { unusedFilename } from '@/utils/unused-filename';

describe('unusedFilename', () => {
  it('keeps a filename that is not taken', () => {
    expect(unusedFilename('Remiss Kronofogden - AOT-1.pdf', ['Annat.pdf'])).toBe('Remiss Kronofogden - AOT-1.pdf');
  });

  it('numbers a filename that is taken', () => {
    expect(unusedFilename('Remiss Kronofogden - AOT-1.pdf', ['Remiss Kronofogden - AOT-1.pdf'])).toBe('Remiss Kronofogden - AOT-1 (2).pdf');
  });

  it('goes past the numbers that are taken too, whatever their casing', () => {
    expect(unusedFilename('Remiss.pdf', ['remiss.PDF', 'Remiss (2).pdf'])).toBe('Remiss (3).pdf');
  });

  it('puts the number before the last ending only', () => {
    expect(unusedFilename('arkiv.tar.gz', ['arkiv.tar.gz'])).toBe('arkiv.tar (2).gz');
    expect(unusedFilename('.gitignore', ['.gitignore'])).toBe('.gitignore (2)');
  });
});
