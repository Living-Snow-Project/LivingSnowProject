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

    create() {
      if (files.has(this.uri)) {
        throw new Error(`a file already exists at ${this.uri}`);
      }
      files.add(this.uri);
    }

    write(content: string) {
      files.add(this.uri);
      contents.set(this.uri, content);
    }

    copy(destination: File) {
      if (!files.has(this.uri)) {
        throw new Error(`no file at ${this.uri}`);
      }
      files.add(destination.uri);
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
