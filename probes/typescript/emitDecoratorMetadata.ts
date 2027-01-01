// output
// Writes the types of decorated code into the output, as NestJS and TypeORM need.
// needs: {"experimentalDecorators": true}
declare function Column(target: object, key: string): void;
export class User {
  @Column name: string = "";
}
