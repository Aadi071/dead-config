// allows TS1206
// Uses the older kind of decorators, as Angular and NestJS do.
declare function Inject(target: object, key: string | undefined, index: number): void;
export class Service {
  constructor(@Inject readonly name: string) {}
}
