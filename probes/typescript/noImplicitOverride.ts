// error TS4114
// A method that replaces one of the parent class has to say "override".
class Animal {
  speak(): void {}
}
export class Dog extends Animal {
  speak(): void {}
}
