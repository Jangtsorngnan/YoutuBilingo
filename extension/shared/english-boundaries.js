const base=new Set('accept add allow appear ask become begin believe bring build burn call change choose collect compare complete consider consume contain continue confront create depict describe develop discuss do explain explore feel find finish follow force gather get give gleam go grip help hide hold keep know learn leave lie like listen live lock look make mean move need notice offer open paint plan play plot prepare provide read record recount reflect reinforce remain remember report represent return reveal rise run say see shape show speak stand start stop study support take talk teach tell test think transform try turn understand use visit wait walk want watch work write captivate convey recall suggest portray opt rebel tackle flood emerge restrain belong invite express intend recognize debut sculpt tense fill support seek erode rinse conform fit celebrate consume happen replace float derive argue command'.split(' '));
const irregular=new Set('am is are was were be been being have has had can could will would shall should may might must did does done said saw seen made took taken gave given went gone came became become got gotten knew known thought found felt left kept brought began begun built chose chosen told understood spoke spoken wrote written read met lost held heard bought sold paid ran won spent wore grew lies lay'.split(' '));
const dangling=new Set('because although though unless until whereas while if when that which who where what how why after before since once between both either neither and or but to of as for with in on at by from during about within above below beyond inside outside a an the'.split(' '));
const complements=new Set('want need choose try plan hope agree expect decide begin start learn continue intend prefer promise offer fail manage attempt seem appear tend wish dare used going able unable ready willing likely unlikely supposed required allowed forced eager enough hard harder easy easier difficult possible impossible better best way ability opportunity chance reason decision desire time order'.split(' '));
const modifiers=new Set('my your his her its our their this these those very just big small new old first last full high rare private public personal visual central complete finest attractive own huge dark fond divine long real strange actual different same entire'.split(' '));
const transitive=new Set('hold enjoy tackle depict describe contain become create confront accept collect compare complete consider consume explain explore find follow force give keep know make mean need notice paint provide read represent reveal see shape show support take tell think understand use want watch'.split(' '));
const auxiliaries=new Set('am is are was were be been being have has had can could will would shall should may might must did does'.split(' '));
const reporting=new Set('think know believe say mean tell realize realise'.split(' '));
const boundAuxiliary=/^(?:cannot|can't|couldn't|won't|wouldn't|shouldn't|mustn't|isn't|aren't|wasn't|weren't|hasn't|haven't|hadn't|don't|doesn't|didn't|i'm|you're|we're|they're|he's|she's|it's|there's|here's|i've|you've|we've|they've|i'll|you'll|we'll|they'll)$/u;
const withComplements=new Set('fill deal compare agree associate combine connect replace'.split(' '));
const phrases=['figure out','find out','look up','look into','give up','take off','carry out','put off','set up','as much as possible','as fast as possible','in the form of','in order to','a lot of','kind of','out of','such as','rather than','more than','less than','going to','have to','used to','able to','more and more','according to','for example','right now','so that','long before','not only','but also'].map(s=>s.split(' '));
export const englishToken=word=>String(word??'').toLowerCase().replaceAll('’',"'").replace(/^[^a-z]+|[^a-z']+$/gu,'');
function root(word,set){
 if(set.has(word))return word;
 for(const suffix of ['ing','ied','ed','s'])if(word.endsWith(suffix)){
  const stem=word.slice(0,-suffix.length);
  for(const candidate of [stem,stem+'e',suffix==='ied'?stem+'y':'',stem.replace(/(.)\1$/u,'$1')])if(set.has(candidate))return candidate;
 }
 return '';
}
export function englishVerb(word){return irregular.has(word)||boundAuxiliary.test(word)||Boolean(root(word,base)||root(word,reporting))||(/^[a-z]{4,}ed$/u.test(word)&&! /^(?:hundred|red|bed|seed|wicked|sacred)$/u.test(word));}
export function hasEnglishPredicate(words){return words.some((word,i)=>englishVerb(englishToken(word))&&!/^(?:a|an|the|my|your|his|her|its|our|their)$/u.test(englishToken(words[i-1])));}
function coordinatedSubject(words){
 const keys=words.slice(0,8).map(englishToken),predicate=keys.findIndex(word=>auxiliaries.has(word));
 const subject=keys.slice(0,predicate);
 return predicate>=3&&subject.some(word=>/^(?:and|or)$/u.test(word))&&
  subject.every(word=>!englishVerb(word)&&(!dangling.has(word)||/^(?:and|or|a|an|the)$/u.test(word)));
}
export function englishClauseStart(words){
 const keys=words.slice(0,14).map(englishToken),first=keys[0]||'';
 if(coordinatedSubject(words))return true;
 if(/^(?:i'm|you're|we're|they're|he's|she's|it's|i've|we've|they've|i'll|you'll|we'll|they'll)$/u.test(first))return true;
 if(/^(?:i|you|we|they|he|she|it|there)$/u.test(first)){
  const next=keys.slice(1).find(word=>!/(?:ly$|^(?:always|never|often|already|still|now|no|longer)$)/u.test(word));
  return englishVerb(next||'');
 }
 if(irregular.has(first)&&/^(?:i|you|we|they|he|she|it)$/u.test(keys[1]||''))return true;
 if(/^(?:just|only|now|then|also|eventually|finally)$/u.test(first))return englishClauseStart(words.slice(1));
 if(first.endsWith('ly'))return false;
 if(!first||englishVerb(first)||(dangling.has(first)&&! /^(?:the|a|an)$/u.test(first)))return false;
 // Restrict noun subjects to explicit determiners/possessives or a proper name.
 if(!/^(?:the|a|an|my|your|his|her|its|our|their|this|these|those|that|another|many|some|several|every|each)$/u.test(first)&&! /^[A-Z]/u.test(String(words[0]))){
  // Automatic captions often lowercase names and noun subjects.
  const following=keys.slice(1,5).find(word=>!/(?:ly$|^(?:no|longer|still|now|already)$)/u.test(word));
  const modifiedSubject=(modifiers.has(first)||/(?:ic|ical|ous|ful|ive|al)$/u.test(first))&&keys.slice(2,6).some(word=>auxiliaries.has(word));
  if(!modifiedSubject&&(!following||!englishVerb(following)||base.has(following)||following.endsWith('ing')))return false;
 }
 for(let i=1;i<Math.min(12,keys.length);i++){
  // A comma-ended noun can resemble a verb in a list (for example, "TV shows,").
  if(/[,，]["'”’」』)\]]*$/u.test(String(words[i])))break;
  if(/^(?:to|like|that|who|which|as|than|and|or|but)$/u.test(keys[i]))break;
  if(i>1&&/^(?:a|an|the)$/u.test(keys[i])&&!/^(?:of|in|on|at|with|for|from)$/u.test(keys[i-1]))break;
  if(!(i===1&&base.has(keys[i]))&&englishVerb(keys[i])&&!keys[i].endsWith('ing')&&!/^(?:a|an|the|my|your|his|her|its|our|their)$/u.test(keys[i-1]))return true;
 }
 return false;
}
// Pair protection ends at its own closing conjunction, not at an arbitrary word window.
function pairedConjunction(words,cut){
 const next=englishToken(words[cut]);
 const pairs={between:'and',both:'and',either:'or',neither:'nor'};
 for(let i=cut-1;i>=Math.max(0,cut-24);i--){
  if(/[,;.!?]["')\]]*$/u.test(String(words[i])))break;
  const close=pairs[englishToken(words[i])];
  if(close)return next===close&&!words.slice(i+1,cut).some(w=>englishToken(w)===close);
 }
 return false;
}
function clearContinuation(words,cut){
 const next=englishToken(words[cut]);
 return relativeClauseStart(words,cut)||(/^(?:and|or|but|yet|so|because|although|though|whereas|while|if|when|unless|since|after|before|once|until)$/u.test(next)&&englishClauseStart(words.slice(cut+1)));
}
// A developed relative can stand as a subtitle continuation. Complement clauses
// after reporting/transitive verbs and 'that of' nominal references stay attached.
export function relativeClauseStart(words,cut){
 const marker=englishToken(words[cut]),previous=englishToken(words[cut-1]),next=englishToken(words[cut+1]);
 return /^(?:that|which|who)$/u.test(marker)&&
  !dangling.has(previous)&&!auxiliaries.has(previous)&&
  !root(previous,reporting)&&!root(previous,transitive)&&
  (englishClauseStart(words.slice(cut+1))||englishVerb(next)&&!next.endsWith('ing')&&!/^(?:i|you|we|they|he|she|it|there|here)'/u.test(next));
}
export function englishClauseBoundary(words,cut,{simple=false}={}){
 const marker=englishToken(words[cut]),next=englishToken(words[cut+1]);
 if(simple&&/^(?:that|which|who|where|why|how|what)$/u.test(marker))return englishClauseStart(words.slice(cut+1))||englishVerb(next)&&!next.endsWith('ing');
 if(relativeClauseStart(words,cut))return true;
 if(marker==='only'&&next==='to')return Boolean(englishVerb(englishToken(words[cut+2])));
 if(/^(?:now|then|also|eventually|finally)$/u.test(marker))return englishClauseStart(words.slice(cut+1));
 if(!/^(?:and|but|or|yet|so|because|although|though|whereas|while|if|when|where|unless|since|after|before|until|once)$/u.test(marker))return false;
 return englishClauseStart(words.slice(cut+1))||/^(?:and|or|but)$/u.test(marker)&&next.endsWith('ing')&&englishVerb(next);
}
export function protectedEnglishBoundary(words,cut,{pause=false}={}){
 const previous=englishToken(words[cut-1]),next=englishToken(words[cut]);
 if(/[,;.!?]["')\]]*$/u.test(String(words[cut-1]??'')))return false;
 if(/^(?:and|or)$/u.test(next)&&coordinatedSubject(words.slice(cut-1)))return true;
 if(!pause&&root(previous,reporting)&&englishClauseStart(words.slice(cut)))return true;
 if(!pause&&/^(?:just|only|now|then|also|eventually|finally)$/u.test(previous)&&englishClauseStart(words.slice(cut)))return true;
 if(/'s$/u.test(previous)&&!boundAuxiliary.test(previous))return true;
 if(/^(?:a|an|the|my|your|his|her|its|our|their|this|these|those)$/u.test(previous))return true;
 if(!pause&&next==='this'&&/(?:ous|ive|ful|ical|ic)$/u.test(englishToken(words[cut+1]))&&!englishVerb(previous))return true;
 if(!pause&&dangling.has(previous)&&!(/^(?:and|or|but)$/u.test(next)&&englishClauseStart(words.slice(cut+1))))return true;
 if(/^(?:i|you|he|she|we|they|it)$/u.test(previous)&&!englishClauseStart(words.slice(cut)))return true;
 if((auxiliaries.has(previous)||boundAuxiliary.test(previous))&&!/^(?:and|or|but)$/u.test(next)&&!(/^(?:now|then|also|eventually|finally)$/u.test(next)&&englishClauseStart(words.slice(cut+1))))return true;
 if(/^(?:not|never)$/u.test(previous))return true;
 if(/^\d+(?:[.,]\d+)*$/u.test(String(words[cut-1]??''))&&(/^(?:hundred|thousand|million|billion|trillion|percent|years?|months?|weeks?|days?|hours?|minutes?|seconds?|meters?|metres?|miles?|kilometers?|kilometres?|dollars?|pounds?|euros?)$/u.test(next)||/^\d/u.test(String(words[cut]??''))))return true;
 if(/^[A-Z][a-z]/u.test(String(words[cut-1]??''))&&/^[A-Z][a-z]/u.test(String(words[cut]??''))&&!englishClauseStart(words.slice(cut)))return true;
 if(!pause&&modifiers.has(previous)&&!clearContinuation(words,cut)&&! /^(?:i|you|he|she|we|they|it|there)$/u.test(next)&&!(/^(?:my|your|his|her|its|our|their)$/u.test(next)&&expandedNominal(words.slice(cut,cut+14))))return true;
 if(!pause&&/(?:ic|ical|ous|ful|ive|al)$/u.test(previous)&&!clearContinuation(words,cut)&&!englishClauseStart(words.slice(cut))&&!(/^(?:my|your|his|her|its|our|their)$/u.test(next)&&expandedNominal(words.slice(cut,cut+14))))return true;
 // A bare noun followed by a predicate may still be the head of the noun
 // phrase on the left. Do not treat its predicate as proof of a new sentence.
 if(!pause&&!englishVerb(previous)&&!dangling.has(next)&&! /^(?:i|you|he|she|we|they|it|there|the|a|an|this|these|those|my|your|his|her|its|our|their|especially|particularly|however|therefore|meanwhile|furthermore|nevertheless|instead|now|then|also|eventually|finally)$/u.test(next)){
  const left=words.slice(Math.max(0,cut-5),cut).map(englishToken);
  const determiner=left.findLastIndex(word=>/^(?:a|an|the|my|your|his|her|its|our|their|this|these|those)$/u.test(word));
  if(determiner>=0&&left.slice(determiner+1).every(word=>!englishVerb(word)&&!dangling.has(word)))return true;
 }
 if(!pause&&/(?:^| )and (?:just |only )?\d+ years? later$/u.test(words.slice(Math.max(0,cut-8),cut).join(' ').toLowerCase()))return true;
 if(!pause&&/^(?:not|never|that|who|which)$/u.test(next)){
  const explanatory=relativeClauseStart(words,cut);
  const contrast=next==='not'&&/^(?:from|as|because)$/u.test(englishToken(words[cut+1]))&&!englishVerb(previous);
  if(!explanatory&&!contrast)return true;
 }
 if(pairedConjunction(words,cut))return true;
 if(!pause&&/^(?:and|or)$/u.test(englishToken(words[cut+1]))&&!englishVerb(next)&&!englishClauseStart(words.slice(cut)))return true;
 if(next==='to'&&root(previous,complements))return true;
 if(!pause&&root(previous,transitive)&&/^(?:a|an|the|this|that|these|those|my|your|his|her|its|our|their)$/u.test(next))return true;
 if(!pause&&/^(?:him|her|them|it|me|us)$/u.test(previous)&&/^(?:within|above|below|beyond|behind|inside|outside)$/u.test(englishToken(words[cut-2]))&&englishClauseStart(words.slice(cut)))return true;
 if(!pause&&root(previous,transitive)&&!englishClauseStart(words.slice(cut))&&!/^(?:and|or|but)$/u.test(next))return true;
 if(phrases.some(phrase=>{
  for(let start=Math.max(0,cut-phrase.length+1);start<cut;start++)if(start+phrase.length>cut&&phrase.every((word,i)=>englishToken(words[start+i])===word))return true;
  return false;
 }))return true;
 return false;
}
// Expanded list items can be readable subtitles even without their own predicate.
// A conjunction/name alone is insufficient: require a developed nominal phrase.
function expandedNominal(words){
 const keys=words.map(englishToken);
 if(!/^(?:a|an|the|my|your|his|her|its|our|their|this|these|those|that|both)$/u.test(keys[0]||''))return false;
 const stop=keys.findIndex((key,i)=>i>0&&/^(?:and|or|but)$/u.test(key));
 const phrase=keys.slice(0,stop<0?keys.length:stop);
 return phrase.length>=5&&phrase.slice(1,8).some(key=>/^(?:of|in|on|at|with|for|from|to)$/u.test(key));
}
export function naturalEnglishBoundary(words,cut){
 const previous=englishToken(words[cut-1]),right=words.slice(cut,cut+14),first=englishToken(right[0]),second=englishToken(right[1]);
 if(protectedEnglishBoundary(words,cut))return 0;
 if(/[,，]["')\]]*$/u.test(String(words[cut-1]??'')))return 2;
 if(englishClauseBoundary(words,cut))return 1;
 if(/^(?:and|or|but|yet|so|because|although|though|whereas|while|if|when|unless|since|after|before|once|until|without)$/u.test(first)){
  if(first==='and'&&/^(?:a|an|the)$/u.test(second)){
   const relative=right.slice(2,11).findIndex(word=>/^(?:that|which|who)$/u.test(englishToken(word)));
   if(relative>=0&&hasEnglishPredicate(right.slice(relative+3)))return 1;
  }
  if(/^(?:and|or)$/u.test(first)&&expandedNominal(right.slice(1))&&!pairedConjunction(words,cut))return .8;
  if(first==='but'&&second==='also'&&words.slice(Math.max(0,cut-30),cut).map(englishToken).join(' ').includes('not only'))return 1;
  if(first==='but'&&!words.slice(Math.max(0,cut-25),cut).map(englishToken).join(' ').includes('not only')&&/^(?:especially|particularly|instead|rather|a|an|the)$/u.test(second))return 1;
  if(/^(?:while|after|before|since|when|once|until|without)$/u.test(first)&&englishVerb(second)&&/(?:ed|ing)$/u.test(second))return 1;
  // Longer subtitles may divide coordinated objects or predicates with a shared subject.
  if(/^(?:and|or)$/u.test(first))return .6;
  return 0;
 }
 if(/^(?:my|your|his|her|its|our|their)$/u.test(first)&&expandedNominal(right)&&!englishVerb(previous))return .8;
 if(/^(?:especially|particularly)$/u.test(first)&&expandedNominal(right.slice(1)))return .7;
 if(first==='not'&&/^(?:from|as|because)$/u.test(second)&&!englishVerb(previous))return 1;
 if(/^(?:however|therefore|meanwhile|furthermore|nevertheless|instead)$/u.test(first))return hasEnglishPredicate(right.slice(1))?1.5:0;
 if(/^(?:with|without)$/u.test(first)&&!root(previous,withComplements)){
  const continuation=right.slice(1),stop=continuation.findIndex(word=>/^(?:and|or|but|because|when|if|while|that|which|who)$/u.test(englishToken(word)));
  if(hasEnglishPredicate(stop<0?continuation:continuation.slice(0,stop)))return 1;
 }
 if(first.endsWith('ing')&&englishVerb(first)&&/^(?:him|her|them|it|the|a|an|its|his|their)$/u.test(second))return 1;
 if(first==='to'&&base.has(second)&&!root(previous,complements))return 1;
 if(/^(?:within|above|below|beyond|inside|outside)$/u.test(first)&&hasEnglishPredicate(right.slice(1)))return 1;
 if(/^(?:why|how|what)$/u.test(first)&&englishVerb(second))return 1.5;
 if(englishClauseStart(right)&&!dangling.has(previous)&&!root(previous,reporting))return 1.2;
 return 0;
}
