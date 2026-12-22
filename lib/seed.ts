/** Sample questions for a brand-new database, so a practice show works at once. The team replaces them. */
export interface SampleQuestion {
  round: number;
  text: string;
  answer: string;
  sub: string;
  also: string[];
  clue: string;
  fact: string;
}
const q = (round: number, text: string, answer: string, sub: string, also: string[], clue: string, fact: string): SampleQuestion => ({ round, text, answer, sub, also, clue, fact });

export const SAMPLE_QUESTIONS: SampleQuestion[] = [
  q(1, 'Which planet in our solar system spins the slowest?', 'Venus', 'One spin takes about 243 Earth days', ['Shukra', 'शुक्र'], 'It is also the hottest planet', 'One spin of Venus takes longer than its whole trip around the Sun.'),
  q(1, 'Which Indian city is called the Pink City?', 'Jaipur', 'Rajasthan', ['जयपुर'], 'Hawa Mahal is there', 'It was painted pink in 1876 to welcome a royal visitor.'),
  q(1, 'How many players does one kabaddi team have on the court?', 'Seven', '', ['7', 'सात'], 'The same as the colours of a rainbow', ''),
  q(1, 'Who wrote the national anthem of India?', 'Rabindranath Tagore', 'Jana Gana Mana', ['Tagore', 'Rabindranath Thakur'], 'He won the Nobel Prize in Literature', 'He won the Nobel Prize in Literature in 1913.'),
  q(1, 'Which animal is on the logo of the Make in India campaign?', 'Lion', '', ['Sher', 'शेर'], 'The king of the jungle', ''),
  q(1, 'What is the capital of Australia?', 'Canberra', 'Not Sydney, not Melbourne', [], 'It starts with C', 'It was chosen as a compromise between Sydney and Melbourne.'),
  q(1, 'Which gas do plants take in to make their food?', 'Carbon dioxide', 'CO₂', ['CO2'], 'We breathe it out', ''),
  q(1, 'In which year did India win its first cricket World Cup?', '1983', 'Lord’s, London', ['Eighty three', '83'], 'Kapil Dev was the captain', 'India beat the West Indies in the final at Lord’s.'),
  q(1, 'What is the hardest natural material on Earth?', 'Diamond', '', ['Heera', 'हीरा'], 'It is made only of carbon', ''),
  q(1, 'Which is the longest river in India?', 'Ganga', 'About 2,500 km', ['Ganges', 'गंगा'], 'It flows past Varanasi', ''),
  q(0, 'Which country gave the Statue of Liberty to the USA?', 'France', '', [], 'Its capital has the Eiffel Tower', ''),
  q(0, 'How many bones does an adult human body have?', '206', '', ['Two hundred and six'], 'A little over 200', ''),
];
