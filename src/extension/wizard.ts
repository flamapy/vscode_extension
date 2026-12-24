import * as vscode from 'vscode';

import type { EngineWorkerService } from '../../flamapy-ide/packages/plugin-flamapy-engine/src/services';
import type { Values } from '../product/model';

interface Question {
  currentQuestion: string;
  currentQuestionType: 'optional' | 'or' | 'alternative';
  possibleOptions: Array<{ id: number; name: string }>;
}
interface Answer {
  valid: boolean;
  nextQuestion?: Question;
  configuration?: Values;
  contradiction?: { msg: string };
}

/** The configurator of flamapy, that asks group by group and applies the consequences. */
export async function askQuestions(worker: EngineWorkerService): Promise<Values | undefined> {
  let question = (await worker.call('startConfigurator')) as Question;
  let problem = '';
  for (let step = 1; ;) {
    const answer = await ask(question, step, problem);
    if (answer === undefined) return undefined;
    problem = '';
    if (answer === 'back') {
      question = (await worker.call('undoAnswer')) as Question;
      step -= 1;
      continue;
    }
    const result = (await worker.call('answerQuestion', answer)) as Answer;
    if (!result.valid) {
      problem = result.contradiction?.msg ?? 'The model does not allow it.';
    } else if (result.configuration) {
      return result.configuration;
    } else {
      question = result.nextQuestion!;
      step += 1;
    }
  }
}

function ask(question: Question, step: number, problem: string): Promise<number[] | 'back' | undefined> {
  const { currentQuestion, currentQuestionType: type, possibleOptions } = question;
  const list = vscode.window.createQuickPick<vscode.QuickPickItem & { option: number }>();
  list.title = problem || currentQuestion;
  list.step = step;
  list.placeholder = { optional: 'Any of them, or none', or: 'At least one', alternative: 'Exactly one' }[type];
  list.canSelectMany = type !== 'alternative';
  list.ignoreFocusOut = true;
  list.items = possibleOptions.map(({ id, name }) => ({ label: name, option: id }));
  if (step > 1) list.buttons = [vscode.QuickInputButtons.Back];
  return new Promise((resolve) => {
    list.onDidAccept(() => {
      const chosen = list.selectedItems.map(({ option }) => option);
      if (chosen.length === 0 && type !== 'optional') {
        list.title = `${currentQuestion} (at least one)`;
        return;
      }
      resolve(chosen);
      list.dispose();
    });
    list.onDidTriggerButton(() => {
      resolve('back');
      list.dispose();
    });
    list.onDidHide(() => {
      resolve(undefined);
      list.dispose();
    });
    list.show();
  });
}
