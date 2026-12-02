import { ValidationError } from 'class-validator';
import { ErrorCode } from './error-codes';

export interface FieldValidationError {
  field: string;
  code: ErrorCode;
}

const CONSTRAINT_CODES: Record<string, ErrorCode> = {
  isNotEmpty: ErrorCode.VALIDATION_REQUIRED,
  isDefined: ErrorCode.VALIDATION_REQUIRED,
  isString: ErrorCode.VALIDATION_STRING,
  isEmail: ErrorCode.VALIDATION_EMAIL,
  maxLength: ErrorCode.VALIDATION_MAX_LENGTH,
  minLength: ErrorCode.VALIDATION_MIN_LENGTH,
  isStrongPassword: ErrorCode.VALIDATION_STRONG_PASSWORD,
  isBoolean: ErrorCode.VALIDATION_BOOLEAN,
  equals: ErrorCode.VALIDATION_EQUALS,
  isIn: ErrorCode.VALIDATION_ONE_OF,
  isInt: ErrorCode.VALIDATION_INT,
  min: ErrorCode.VALIDATION_MIN,
  max: ErrorCode.VALIDATION_MAX,
  isNumber: ErrorCode.VALIDATION_NUMBER,
  isNumberString: ErrorCode.VALIDATION_NUMBER_STRING,
  isArray: ErrorCode.VALIDATION_ARRAY,
  arrayNotEmpty: ErrorCode.VALIDATION_ARRAY_NOT_EMPTY,
  isUUID: ErrorCode.VALIDATION_UUID,
  isEnum: ErrorCode.VALIDATION_ENUM,
  isObject: ErrorCode.VALIDATION_OBJECT,
  length: ErrorCode.VALIDATION_LENGTH,
  matches: ErrorCode.VALIDATION_PATTERN,
  nestedValidation: ErrorCode.VALIDATION_NESTED,
  whitelistValidation: ErrorCode.VALIDATION_INVALID,
};

const flatten = (
  errors: ValidationError[],
  parentPath: string[] = [],
): FieldValidationError[] => {
  const result: FieldValidationError[] = [];

  for (const error of errors) {
    const path = [...parentPath, error.property].filter(Boolean);

    for (const constraint of Object.keys(error.constraints ?? {})) {
      result.push({
        field: path.join('.'),
        code: CONSTRAINT_CODES[constraint] ?? ErrorCode.VALIDATION_INVALID,
      });
    }

    if (error.children?.length) {
      result.push(...flatten(error.children, path));
    }
  }

  return result;
};

export const toFieldValidationErrors = (
  errors: ValidationError[],
): FieldValidationError[] => flatten(errors);
