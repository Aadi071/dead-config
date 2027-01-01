// error TS2612
// Creates class fields the way JavaScript itself does.
// needs: {"target": "es2015"}
class Animal {
  name: string | number = "";
}
export class Dog extends Animal {
  name: string;
}
