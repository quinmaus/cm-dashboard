// The pose dares that show before each photo. Keep the pack names the same as PACKS in booth/model.js.
export const packs = {
  silly: { title: "Silly", dares: [
    "Make the face you make when the Wi-Fi goes out", "You just smelled something awful", "Best fish face wins",
    "Be a statue in a museum", "Your left foot is made of jelly", "You’re a cat who saw a cucumber",
    "Puff up like a pufferfish", "Pretend you’re upside down", "Everyone be a different vegetable",
    "Your hair is on fire, but you’re polite about it", "Show us your best robot", "You’ve been turned into a chicken",
    "Try to lick your own elbow", "Make the biggest smile you can", "Act like the camera is a mirror",
    "Swap faces with the person next to you"] },
  movies: { title: "Movies", dares: [
    "You’re in a heist, and the alarm just went off", "The monster is right behind you", "Superhero landing",
    "Movie poster: serious faces, look into the distance", "You’re the villain, and the plan is working",
    "Run in slow motion", "The spaceship is landing", "Romantic comedy: you just bumped into each other",
    "You’re detectives, and someone here did it", "Old western: draw!", "The dinosaur got loose",
    "You just won an award you didn’t expect", "Silent movie: very dramatic", "Sail away on the front of the ship"] },
  party: { title: "Party", dares: [
    "Dance move, right now", "Cheers! Raise a glass, real or not", "Point at the best dancer here",
    "Air guitar solo", "Everybody jump", "Throw your hands up", "Group hug, squeeze everyone in",
    "Strike your album cover pose", "Conga line", "Whisper a secret about the host", "Blow out the candles",
    "Sing the high note", "High five and hold it", "Show off your party shoes"] },
  acting: { title: "Feelings", dares: [
    "You just got the best news ever", "You forgot to do your homework", "You’re trying very hard not to laugh",
    "Someone ate the last slice", "Surprise party! Look surprised", "You’re too cool for this photo",
    "You just saw a puppy", "You lost your phone, and it’s in your hand", "Angry baby", "Proud parents",
    "You’re very, very sleepy", "You know something they don’t"] }
};

// Deals dares in a mixed order, and doesn't repeat one until they have all come up.
export function dealer({ packs: chosen, own }) {
  const all = [...own, ...chosen.flatMap(name => packs[name]?.dares || [])];
  let deck = [];
  return () => {
    if (!deck.length) {
      deck = [...all];
      for (let index = deck.length - 1; index > 0; index--) {
        const other = Math.floor(Math.random() * (index + 1));
        [deck[index], deck[other]] = [deck[other], deck[index]];
      }
    }
    return deck.pop() || "";
  };
}
