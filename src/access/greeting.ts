/**
 * Cómo saludar a un alumno: «Bienvenido», «Bienvenida» o la forma neutra.
 *
 * Orden: lo que eligió el profe → el sexo cargado en la ficha → el nombre de pila.
 * Si el nombre no alcanza para saberlo (apodos, nombres que se usan de las dos formas,
 * nombres que no conocemos), va la forma neutra: mejor neutro que equivocado.
 */
import { Greeting } from './repository';

const plain = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const set = (list: string): Set<string> => new Set(list.split(/\s+/).filter(Boolean));

/** Se usan de las dos formas, o son apodos que no dicen nada. */
const AMBIGUOUS = set(`
  alex ale agus juli dani gaby gabi cris pau fran andy sam charlie rene noa noe sasha nikita misha vale ro lu
  jo jackie toni tony chris pat robin kim lee jess jesse jamie morgan taylor jordan cameron ariel alexis noel guille
  cruz angeles trinidad guadalupe rosario dominique michele andrea
`);

const MALE = set(`
  juan jose luis carlos jorge miguel angel daniel gabriel rafael manuel samuel ismael joel abel david javier xavier
  victor hector nestor oscar cesar omar ivan adrian julian fabian damian cristian christian sebastian german hernan
  martin agustin joaquin benjamin valentin tomas nicolas matias lucas marcos andres jesus jonas elias isaias tobias
  thomas felipe enrique vicente jaime dante alan brian bryan kevin ian john jonathan jonatan nathan natan esteban
  ruben simon ramon leon gaston nahuel max axel uriel ezequiel emanuel emmanuel lionel leonel bautista battista benja
  nico mati tomi juampi juanma juancho pepe quique fede seba rodri gonza edu rober walter roger oliver cristobal
  anibal raul saul paul michel jean pierre giovanni luigi gianni luca lucca luka joshua josue mattia ezra borja
  ignacio nacho facu lauti joaco manu rafa santino dylan dilan liam noah ethan eitan elian ciro lorenzo enzo
  bruno mateo matheo teo theo felix fidel abraham isaac jacob moises aaron aron efrain eliseo ezequias guillermo
  william willy edgar edgardo oswaldo osvaldo wilson nelson edison jefferson anderson jhon jhonatan yoel yair
  amir omer amit eric erik erick patrick frank franz hans karl carl mark marc jordi oriol pol arnau
  roque jeremias zacarias ulises aquiles hercules santi
`);

const FEMALE = set(`
  carmen belen pilar isabel raquel ines beatriz luz sol mercedes dolores lourdes nieves abril ruth esther ester
  noemi rocio consuelo amparo socorro milagros milagro miriam myriam maite irene ivonne yvonne nicole michelle
  denise jazmin yazmin maribel anabel mabel marisol soledad natividad caridad piedad edith judith elizabeth lizbeth
  karen carolin evelyn evelin jaqueline jacqueline margot monserrat montserrat paz flor mar zoe chloe cloe noeli
  araceli aracely nelly nancy betty wendy sandy mary lucy daisy kelly emily sofi cande mica meli caro male vicky
  vicki ceci cami mili euge majo belu ayelen ailen aylen anahi itati maiten rayen lis liz ingrid astrid sigrid
  brigitte charlotte juliette lisette ivette yanet janet jeannette scarlett dolly lily lili mimi naomi rubi leonor
  abigail rachel mishel giselle gisel gisele anabell annabel maricel nahir yamile charo flo lola pili mavi maru
  viki sole romi luli loli flopy tati cata coni conny delfi guada jime vir vero xime zule
  agnes iris doris gladys nelida haydee beatrice alice louise marie anne jane kate rose ruth sarah sara hannah
  eve esperanza
`);

/** Nombre de pila tal como se puede usar en un saludo; vacío si el campo no parece un nombre. */
export function greetingName(name: string | null | undefined): string {
  const first = (name ?? '').trim().split(/\s+/)[0] ?? '';
  if (!/^[A-Za-zÀ-ÖØ-öø-ÿ'’-]{2,30}$/.test(first)) return '';
  // Todo en mayúsculas o todo en minúsculas: se acomoda. Si ya viene mezclado, se respeta.
  if (first === first.toLowerCase() || first === first.toUpperCase()) return first.charAt(0).toUpperCase() + first.slice(1).toLowerCase();
  return first;
}

export function guessGreeting(name: string | null | undefined): Greeting {
  const first = plain(greetingName(name));
  if (!first) return 'n';
  if (AMBIGUOUS.has(first)) return 'n';
  if (MALE.has(first)) return 'm';
  if (FEMALE.has(first)) return 'f';
  if (first.length >= 3 && first.endsWith('a')) return 'f';
  if (first.length >= 3 && first.endsWith('o')) return 'm';
  return 'n';
}

export function resolveGreeting(chosen: Greeting | null | undefined, sex: 'MALE' | 'FEMALE' | null | undefined, name: string | null | undefined): Greeting {
  if (chosen) return chosen;
  if (sex === 'MALE') return 'm';
  if (sex === 'FEMALE') return 'f';
  return guessGreeting(name);
}

/** «Bienvenido», «Bienvenida» o, en la forma neutra, «Te damos la bienvenida». */
export function welcomeWord(g: Greeting): string {
  return g === 'f' ? 'Bienvenida' : g === 'm' ? 'Bienvenido' : 'Te damos la bienvenida';
}
