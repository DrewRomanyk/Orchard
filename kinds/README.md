# Kinds

Each folder is one kind of artifact, such as pull requests. Orchard knows none of them by name: it reads the folder, and the program in it talks to the source. [The contract](../contracts/artifact/README.md) is all that is needed to write one.

```sh
orchard check-kind kinds/<name>
```

Orchard finds the kinds here, and those in `kinds/` of its data folder. None runs before the owner read what it reaches and allowed exactly its files.
