export function reference({ n }: { n: number }) {
  return {
    result:
      n % 15 === 0 ? 'FizzBuzz' : n % 3 === 0 ? 'Fizz' : n % 5 === 0 ? 'Buzz' : String(n),
  };
}
