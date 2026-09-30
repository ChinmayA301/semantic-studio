export type ProjectFile = {
  path: string;
  content: string;
  stepId?: string;
  generated: boolean;
};
export type BuildEvent = {
  type: 'build.started' | 'build.file' | 'build.compiling' | 'build.completed' | 'build.failed';
  buildId: string;
  elapsedMs: number;
  message: string;
  file?: ProjectFile;
  previewUrl?: string;
};
