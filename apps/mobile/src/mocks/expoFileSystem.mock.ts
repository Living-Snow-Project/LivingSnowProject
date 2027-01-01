// In-memory stand-in for expo-file-system's File, Directory and Paths, for unit tests:
//   jest.mock("expo-file-system", () =>
//     require("../../mocks/expoFileSystem.mock").createExpoFileSystemMock(),
//   );
// A uri exists when it is in mockFiles; mockContents holds what was written to it.
// Paths.document is file:///documents/.
export function createExpoFileSystemMock() {
  const files = new Set<string>();
  const contents = new Map<string, string>();

  type Part = string | { uri: string };

  const toUri = (part: Part) => (typeof part === "string" ? part : part.uri);
  const join = (parts: Part[]) =>
    parts
      .map(toUri)
      .reduce((joined, part) =>
        joined ? `${joined.replace(/\/+$/, "")}/${part}` : part,
      );

  class File {
    uri: string;

    constructor(...parts: Part[]) {
      this.uri = join(parts);
    }

    get exists() {
      return files.has(this.uri);
    }

    get size() {
      return contents.get(this.uri)?.length ?? 0;
    }

    info() {
      return { exists: this.exists, uri: this.uri };
    }

    base64Sync() {
      if (!files.has(this.uri)) {
        throw new Error(`no file at ${this.uri}`);
      }
      return btoa(contents.get(this.uri) ?? "");
    }

    static async downloadFileAsync(_url: string, destination: File) {
      files.add(destination.uri);
      return destination;
    }

    create() {
      if (files.has(this.uri)) {
        throw new Error(`a file already exists at ${this.uri}`);
      }
      files.add(this.uri);
    }

    async write(content: string) {
      await Promise.resolve();
      this.writeSync(content);
    }

    writeSync(content: string) {
      files.add(this.uri);
      contents.set(this.uri, content);
    }

    // The real copy(), move() and write() finish later, so a caller that forgets to await them must see
    // the files unchanged here too.
    async copy(destination: File) {
      await Promise.resolve();
      this.copySync(destination);
    }

    async move(destination: File) {
      await Promise.resolve();
      this.moveSync(destination);
    }

    copySync(destination: File) {
      if (!files.has(this.uri)) {
        throw new Error(`no file at ${this.uri}`);
      }
      files.add(destination.uri);
    }

    moveSync(destination: File) {
      this.copySync(destination);
      contents.set(destination.uri, contents.get(this.uri) ?? "");
      this.delete();
      this.uri = destination.uri;
    }

    delete() {
      files.delete(this.uri);
      contents.delete(this.uri);
    }
  }

  class Directory {
    uri: string;

    constructor(...parts: Part[]) {
      this.uri = `${join(parts).replace(/\/+$/, "")}/`;
    }

    create() {}

    list() {
      return [...files]
        .filter((uri) => uri.startsWith(this.uri))
        .map((uri) => new File(uri));
    }
  }

  return {
    File,
    Directory,
    Paths: {
      get document() {
        return new Directory("file:///documents");
      },
    },
    mockFiles: files,
    mockContents: contents,
  };
}
